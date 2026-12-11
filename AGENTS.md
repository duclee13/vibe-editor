# Workspace Agent Guidelines (`vibe-editor`)

## Permanent Workspace Rules

### Auto-Push After Verification (`.agents/rules/auto-push.md`)

- After completing and verifying any task (typecheck/build passing), ALWAYS automatically stage, commit with a clear message, and push all changes to `origin/main` without waiting for the user to ask. Only skip auto-push if verification fails or the user explicitly says not to push.

## Standard Verification Commands

- **Renderer typecheck:** `npm --prefix renderer run typecheck`
- **Web production build:** `npm --prefix web run build`
