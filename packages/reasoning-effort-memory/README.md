# Reasoning Effort Memory

Remembers reasoning effort by provider and model in browser storage. Intercepts the native model picker's remote.session.selectModel call; when a model is selected again in a conversation, the remembered effort is applied. Default is remembered too.

For a model with no saved preference, the first selection or first send in an untouched draft prefers High, then the first configured effort, then Default. Automatic first-send choices apply only to that conversation and do not change the host's shared model defaults. Existing conversations and manual selections keep their effort.

Install with dsh plugin --profile desktop add <plugin-directory>.
