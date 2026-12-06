import json
import os
import re
import subprocess
import sys

TRUSTED = ("OWNER", "MEMBER", "COLLABORATOR")
SELF_BOT = "claude[bot]"
REVIEW_BOT = "github-actions[bot]"
FIX_MODES = ("fix-pr", "fix-pr-review")
MODES = ("implement",) + FIX_MODES
LOGIN_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
LOGIN_MAX = 100
NUMBER_RE = re.compile(r"^[1-9][0-9]*$")
SLUG_RE = re.compile(r"^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$")
PR_EVENTS = ("pull_request", "pull_request_target", "pull_request_review", "pull_request_review_comment")
PAGE_LIMIT = 500
TIMEOUT = 60
FIELDS = "pageInfo { hasNextPage endCursor } nodes { authorAssociation author { __typename login } }"

Q_COMMENTS = (
    "query($owner: String!, $name: String!, $number: Int!, $cursor: String) {"
    " repository(owner: $owner, name: $name) {"
    " issueOrPullRequest(number: $number) {"
    " __typename"
    " ... on Issue { comments(first: 100, after: $cursor) { " + FIELDS + " } }"
    " ... on PullRequest { comments(first: 100, after: $cursor) { " + FIELDS + " } }"
    " } } }"
)

Q_REVIEWS = (
    "query($owner: String!, $name: String!, $number: Int!, $cursor: String) {"
    " repository(owner: $owner, name: $name) {"
    " pullRequest(number: $number) {"
    " reviews(first: 100, after: $cursor) { " + FIELDS + " }"
    " } } }"
)

Q_THREADS = (
    "query($owner: String!, $name: String!, $number: Int!, $cursor: String) {"
    " repository(owner: $owner, name: $name) {"
    " pullRequest(number: $number) {"
    " reviewThreads(first: 100, after: $cursor) {"
    " pageInfo { hasNextPage endCursor }"
    " nodes { id comments(first: 100) { " + FIELDS + " } }"
    " } } } }"
)

Q_THREAD_COMMENTS = (
    "query($id: ID!, $cursor: String) {"
    " node(id: $id) {"
    " ... on PullRequestReviewThread { comments(first: 100, after: $cursor) { " + FIELDS + " } }"
    " } }"
)


class Stop(Exception):
    pass


def env(name):
    return os.environ.get(name, "")


def graphql(query, fields, numbers):
    argv = ["gh", "api", "graphql", "-f", "query=" + query]
    for key, value in fields.items():
        if value is not None:
            argv += ["-f", key + "=" + value]
    for key, value in numbers.items():
        argv += ["-F", key + "=" + value]
    try:
        proc = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=TIMEOUT)
    except subprocess.TimeoutExpired:
        raise Stop("a GitHub GraphQL request ran past " + str(TIMEOUT) + " seconds")
    except OSError as error:
        raise Stop("gh could not start: " + str(error))
    if proc.returncode != 0:
        detail = " ".join(proc.stderr.decode("utf-8", "replace").split())[:500]
        raise Stop("gh api graphql exited with code " + str(proc.returncode) + ": " + detail)
    try:
        data = json.loads(proc.stdout.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise Stop("gh api graphql returned output that is not valid JSON")
    if not isinstance(data, dict):
        raise Stop("gh api graphql returned JSON that is not an object")
    if "errors" in data:
        raise Stop("the GraphQL response holds errors: " + json.dumps(data["errors"])[:500])
    body = data.get("data")
    if not isinstance(body, dict):
        raise Stop("the GraphQL response holds no data object")
    return body


def child(value, key, label):
    if not isinstance(value, dict) or not isinstance(value.get(key), dict):
        raise Stop(label + " is missing or null in the GraphQL response")
    return value[key]


def connection(value, label):
    if not isinstance(value, dict):
        raise Stop(label + " is missing or null in the GraphQL response")
    info = value.get("pageInfo")
    nodes = value.get("nodes")
    if not isinstance(info, dict):
        raise Stop(label + " has no pageInfo")
    if not isinstance(nodes, list):
        raise Stop(label + " has no nodes list")
    has_next = info.get("hasNextPage")
    end = info.get("endCursor")
    if not isinstance(has_next, bool):
        raise Stop(label + " has no boolean hasNextPage")
    if has_next and (not isinstance(end, str) or not end):
        raise Stop(label + " reports another page but gives no endCursor")
    return nodes, has_next, end


def walk(label, fetch, start=None, first=None):
    cursor = start
    seen = set()
    pages = 0
    result = []
    if first is not None:
        nodes, has_next, end = first
        result.extend(nodes)
        if not has_next:
            return result
        cursor = end
        seen.add(cursor)
    while True:
        pages += 1
        if pages > PAGE_LIMIT:
            raise Stop(label + " has more than " + str(PAGE_LIMIT) + " pages")
        nodes, has_next, end = fetch(cursor)
        result.extend(nodes)
        if not has_next:
            return result
        if end in seen:
            raise Stop(label + " repeated the cursor " + end)
        seen.add(end)
        cursor = end


class Authors:
    def __init__(self):
        self.users = {}
        self.dropped = []
        self.ghosts = 0
        self.counts = {}

    def add(self, nodes, channel):
        self.counts[channel] = self.counts.get(channel, 0) + len(nodes)
        for node in nodes:
            self.record(node, channel)

    def record(self, node, channel):
        if not isinstance(node, dict):
            raise Stop("a " + channel + " item is not an object")
        assoc = node.get("authorAssociation")
        if not isinstance(assoc, str) or not assoc:
            raise Stop("a " + channel + " item has no authorAssociation")
        author = node.get("author")
        if author is None:
            self.ghosts += 1
            return
        if not isinstance(author, dict):
            raise Stop("a " + channel + " item has an author that is not an object")
        kind = author.get("__typename")
        login = author.get("login")
        if not isinstance(kind, str) or not isinstance(login, str):
            raise Stop("a " + channel + " item author has no __typename or login")
        if kind != "User":
            self.dropped.append((login, kind, assoc))
            return
        if not valid_login(login):
            raise Stop("a " + channel + " item has a user login that is not a valid GitHub login: " + json.dumps(login))
        if login.lower() == "ghost":
            self.ghosts += 1
            return
        self.users.setdefault(login, set()).add(assoc)


def valid_login(login):
    return len(login) <= LOGIN_MAX and LOGIN_RE.match(login) is not None


def payload_login(login_var, assoc_var):
    login = env(login_var)
    assoc = env(assoc_var)
    if not login or assoc not in TRUSTED:
        return None
    if login.endswith("[bot]"):
        return None
    if not valid_login(login):
        raise Stop(login_var + " is not a valid GitHub login: " + json.dumps(login))
    if login.lower() == "ghost":
        return None
    return login


def target_kind():
    if env("ISSUE_PR_URL") or env("PR_NUMBER") or env("EVENT_NAME") in PR_EVENTS:
        return "PullRequest"
    return "Issue"


def collect(owner, name, number, kind):
    authors = Authors()
    base = {"owner": owner, "name": name}
    nums = {"number": number}

    def comments_page(cursor):
        data = graphql(Q_COMMENTS, dict(base, cursor=cursor), nums)
        subject = child(child(data, "repository", "repository"), "issueOrPullRequest", "issueOrPullRequest")
        if subject.get("__typename") != kind:
            raise Stop("number " + number + " is a " + str(subject.get("__typename")) + " but the event names a " + kind)
        return connection(subject.get("comments"), "comments")

    authors.add(walk("comments", comments_page), "comments")
    if kind != "PullRequest":
        return authors

    def reviews_page(cursor):
        data = graphql(Q_REVIEWS, dict(base, cursor=cursor), nums)
        pull = child(child(data, "repository", "repository"), "pullRequest", "pullRequest")
        return connection(pull.get("reviews"), "reviews")

    authors.add(walk("reviews", reviews_page), "reviews")

    def threads_page(cursor):
        data = graphql(Q_THREADS, dict(base, cursor=cursor), nums)
        pull = child(child(data, "repository", "repository"), "pullRequest", "pullRequest")
        return connection(pull.get("reviewThreads"), "reviewThreads")

    threads = walk("reviewThreads", threads_page)
    thread_comments = []
    for thread in threads:
        if not isinstance(thread, dict):
            raise Stop("a review thread is not an object")
        thread_id = thread.get("id")
        if not isinstance(thread_id, str) or not thread_id:
            raise Stop("a review thread has no id")
        first = connection(thread.get("comments"), "review thread comments")

        def thread_page(cursor, thread_id=thread_id):
            data = graphql(Q_THREAD_COMMENTS, {"id": thread_id, "cursor": cursor}, {})
            node = child(data, "node", "node")
            return connection(node.get("comments"), "review thread comments")

        thread_comments.extend(walk("review thread " + thread_id, thread_page, first=first))
    authors.add(thread_comments, "review thread comments")
    return authors


def route_bots(mode):
    if mode in FIX_MODES:
        return (SELF_BOT, REVIEW_BOT)
    return (SELF_BOT,)


def build():
    mode = env("MODE")
    if mode not in MODES:
        raise Stop("MODE is not a write route this step serves: " + json.dumps(mode))
    bots = route_bots(mode)
    repo = env("REPO")
    if not SLUG_RE.match(repo):
        raise Stop("REPO is not in owner/name form: " + json.dumps(repo))
    number = env("ISSUE_NUMBER")
    if not NUMBER_RE.match(number):
        raise Stop("ISSUE_NUMBER is not a positive number: " + json.dumps(number))
    owner, name = repo.split("/", 1)
    kind = target_kind()
    authors = collect(owner, name, number, kind)
    included = set()
    excluded = []
    for login, assocs in sorted(authors.users.items()):
        if assocs <= set(TRUSTED):
            included.add(login)
        else:
            excluded.append((login, ",".join(sorted(assocs))))
    payload = []
    for login_var, assoc_var in (("TRIGGER_LOGIN", "TRIGGER_ASSOC"), ("SUBJECT_LOGIN", "SUBJECT_ASSOC")):
        login = payload_login(login_var, assoc_var)
        if login is not None:
            payload.append(login)
            included.add(login)
    excluded = [item for item in excluded if item[0] not in included]
    entries = sorted(included) + list(bots)
    for entry in entries:
        if entry in bots:
            continue
        if not valid_login(entry) or "[" in entry or entry.lower() == "ghost" or entry == "*":
            raise Stop("the list holds an entry that is not allowed: " + json.dumps(entry))
    for bot in bots:
        if bot not in entries:
            raise Stop("the list lacks " + bot)
    log = sys.stderr
    log.write("Target: " + kind + " " + number + " in " + repo + " on the " + mode + " route.\n")
    for channel, count in authors.counts.items():
        log.write("Items read from " + channel + ": " + str(count) + ".\n")
    log.write("Items with a deleted author: " + str(authors.ghosts) + ".\n")
    log.write("Included logins: " + ", ".join(entries) + ".\n")
    if payload:
        log.write("Included from the event payload: " + ", ".join(payload) + ".\n")
    for login, assocs in excluded:
        log.write("Excluded user " + login + " with association " + assocs + ".\n")
    for login, kind_name, assoc in authors.dropped:
        if kind_name == "Bot" and login + "[bot]" in bots:
            continue
        log.write("Excluded " + kind_name + " " + login + " with association " + assoc + ".\n")
    return ",".join(entries)


def main():
    try:
        value = build()
    except Stop as error:
        sys.stderr.write("Comment author list stopped: " + str(error) + "\n")
        return 1
    sys.stdout.write("list=" + value + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
