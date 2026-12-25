# Repo setup

Read this file only when the `app-prd` step 1 check does not find a published `origin`. Take the first rule that applies. After each case that does not stop, run the step 1 check again.

1. **`git status` fails.** Never decide from the text of the git error. Test for a `.git` entry here or in a parent: `d=$PWD; until [ -e "$d/.git" ] || [ "$d" = / ]; do d=$(dirname "$d"); done; [ -e "$d/.git" ]`.
   - An entry exists: git refused to open a real repository (for example "detected dubious ownership"). Stop and report the error. Run no `git init`, create no repository, and push nothing.
   - No entry exists: run `git init`, then follow rule 2.
2. **`git remote get-url origin` fails.** After the user confirms the name, run `gh repo create <name> --private` and add the new repository as `origin`. When the local repo has commits, the same question names the current branch and its number of commits, and states that this history will be published. On that confirmation, run `git push -u origin <branch>`, and do not ask rule 5's question.
3. **`git ls-remote origin` fails.** Stop and report the error. The exit status cannot separate a network failure from an authentication failure or a missing repository, so create no repository and push nothing.
4. **`origin` has no refs and the local repo has no commits.** Bootstrap: create `main` with one **empty** commit (`git commit --allow-empty -m "Initial commit"` plus the attribution footer) and push it. Never put the PRD in this commit.
5. **`origin` has no refs and the local repo has commits.** Push nothing before the user answers. Ask whether to publish the local history to `origin`, and name the current branch and its number of commits. On a yes, run `git push -u origin <branch>`. On any other answer, stop and report that the PRD cannot land until `origin` has a default branch.
