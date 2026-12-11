---
trigger: always_on
description: Automatically stage, commit, and push verified changes to origin/main.
---

# Auto-Push Verified Changes

After completing and verifying any task (typecheck/build passing), ALWAYS automatically stage, commit with a clear message, and push all changes to `origin/main` without waiting for the user to ask. Only skip auto-push if verification fails or the user explicitly says not to push.
