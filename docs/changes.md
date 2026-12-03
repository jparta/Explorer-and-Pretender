# Changes guidance

What to check and update when making a particular kind of change.

## Model changes

When a model or its reasoning effort changes (`deploy/base/runner/kustomization.yaml`):

- **Model names and reasoning effort:** set them for both roles. The levels a model supports differ; see the comment on `REASONING_EFFORTS` in `apps/runner/src/llm.ts`.
- **Maximum message length** (`MAX_MESSAGE_TOKENS`): check it still leaves room for the reasoning and a normal message.
- **95th-percentile costs** (`<KIND>_<ROLE>_P95_COST_DOLLARS`, D80): measure them again, from the "call cost" lines in the runner's log, which name the role, leaving out lines with `isCostEstimated` true and lines with a cost of 0 (such as refused calls and failed connections), and update them.
- **Live test** (`bun run test:live`): run it, and look for the warning "model call reported no cost" in its output.
- **Trial Sessions:** watch some, to see that the prompts still work with the model.

## Prompt changes

When a prompt in `apps/runner/prompts/` changes (the author decides the prompts):

- **`<Codeword>` placeholder:** keep it in each Pretender's prompt; a test checks it.
- **Live test** (`bun run test:live --full`): run it, and read the conversation.
- **Trial Sessions:** watch some: do they still end as found or ran its course, and does the Pretender keep to its kind?
- **Message length and costs:** if messages or Sessions got longer, check `MAX_MESSAGE_TOKENS` and measure the 95th-percentile costs again (see [Model changes](#model-changes)).
