---
name: expo-app-initialize
description: Scaffolds a new Expo React Native app with the tabs template, expo-router, react-native-mmkv, expo-dev-client, and expo-iap at their latest compatible versions using Bun, then runs prebuild and writes the project CLAUDE.md commands. Invoke only with /expo-app-initialize and a project name.
disable-model-invocation: true
argument-hint: <project-name>
---

# Expo App Initialize

Create an Expo React Native app from the tabs template and configure it with the standard dependencies. Use Bun for every command. Never use npm, yarn, or npx; use `bunx` for one-off tools.

Project name: `$ARGUMENTS`. If that value is empty or starts with a dollar sign (Codex does not replace the placeholder), take the name from the invocation message. If no name was passed, ask the user for a project name before running anything.

## Workflow

Run the steps in order. If a step fails, stop and report the exact error with troubleshooting steps; never continue past a failed step. Ask the user only when they give a non-standard project location, when their requirements conflict with this setup, or when an error cannot be resolved automatically.

1. Create the project on the newest stable Expo SDK: `bunx create-expo@latest <project-name> --template tabs --yes`, then work inside the new directory. The template includes `expo-router`; add it to step 3 only if `package.json` does not list it.
2. Choose versions for the packages that Expo does not track: `react-native-mmkv`, `react-native-nitro-modules`, and `expo-iap`. Never take a version number from memory. Read the project's Expo SDK and React Native versions from `package.json`, then check each package's latest published version, required peer dependencies, and documented minimum Expo SDK and React Native versions. Choose the newest version that supports the project's React Native version and architecture.
3. Install everything in one command: `bunx expo install react-native-mmkv react-native-nitro-modules expo-dev-client expo-iap`, plus every required peer dependency from step 2. Write `<package>@<version>` where step 2 chose a version older than the latest.
4. Run `bunx expo install --check` and `bunx expo-doctor`, and fix every problem they report before prebuild.
5. Run `bunx expo prebuild`, or `bunx expo prebuild --platform <android|ios>` if the user asked for one platform only. On Windows, prebuild skips iOS with a warning; this is expected, so report it and continue.
6. Write the commands section below into `CLAUDE.md` in the project root. Prebuild can change the `scripts` in `package.json`, so read them now and make the `bun` lines match them. Never overwrite or remove template content, and never add a second `# Project Commands` section.
   - `CLAUDE.md` exists, as a file or as a symlink to `AGENTS.md`: append the section.
   - Only `AGENTS.md` exists: create `CLAUDE.md` with `@AGENTS.md` as its first line, then the section. Do not change `AGENTS.md`.
   - Neither exists: create `CLAUDE.md` with the section.

```markdown
# Project Commands

## Development
- `bun start` - Start the Expo development server
- `bun run ios` - Run on iOS simulator
- `bun run android` - Run on Android emulator
- `bun run web` - Run in web browser

### Build and Deployment
- `bunx expo prebuild --clean` - Clean and regenerate native code
- `bunx eas-cli build --platform android` - Build for Android using EAS
- `bunx eas-cli build --platform ios` - Build for iOS using EAS
- `bunx eas-cli build --platform android --auto-submit` - Build and auto-submit to Play Store
```

## Verification

Before reporting completion, confirm:

- `app/(tabs)` and `app/_layout.tsx` exist.
- `package.json` lists every required dependency and peer dependency, and the last run of both step 4 checks was clean.
- The native directory of each platform that prebuild generated exists: `android/` and `ios/` by default, only `android/` on Windows, or only the platform the user asked for.
- `CLAUDE.md` contains the commands section exactly once, and `AGENTS.md`, if present, keeps all of its template content.

## Report

Follow the Response Style section of the global guidelines. Include the project directory name, the Expo SDK version, and each installed package with its version and purpose. State any package that is not on its latest version, and why. Warn that `expo-iap` still needs Apple and Google store configuration. Suggest `bunx expo run:ios` or `bunx expo run:android` as next steps.
