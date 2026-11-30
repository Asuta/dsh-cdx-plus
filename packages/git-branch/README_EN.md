# Git Branches

The DSH conversation composer shows the current checkout. Click it to browse or search a tree of local and known remote branches. Clicking a branch selects it; press Enter or choose Checkout from the right-click menu to switch. The same menu offers creating, renaming, deleting, and copying branches.

Remote checkout creates or reuses a matching local tracking branch. Rename and delete apply only to local branches; deletion requires confirmation and uses Git's regular safety checks. Refresh explicitly fetches remote refs without merging or pushing.

Checkout uses the conversation's actual working directory, including linked worktrees. Conversations sharing that checkout see the same branch. Writes follow the conversation's sandbox settings. Disable another branch-picker plugin if both buttons are visible.

Once published, install it separately with `dsh plugin --profile desktop add dsh-asuta-git-branch`, or get it through the `dsh-asuta-cdx-plus` suite.

For local development, run `dsh plugin --profile <profile> add ./plugins/git-branch` from the repository root.
