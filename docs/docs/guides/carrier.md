# Carrier as job executor

[ai-agents-carrier](https://github.com/comtihon/ai-agents-carrier) runs workflows with AI agents. Immich can hand jobs to carrier workflows instead of executing them itself. Which jobs it hands over is configured in _Administration > Settings > Carrier_.

| Mode                              | AI jobs (OCR, Smart Search, Face Detection) | Other jobs                          |
| :-------------------------------- | :------------------------------------------ | :---------------------------------- |
| Built-in (default)                | Machine learning container                  | Immich                              |
| Built-in, AI jobs with carrier    | Carrier, for queues with a workflow         | Immich                              |
| Carrier for all configured queues | Carrier, for queues with a workflow         | Carrier, for queues with a workflow |

A queue without a workflow ID always uses the built-in job. In the default settings only OCR has one (`immich-ocr`), so switching the mode changes nothing else.

:::danger
Carrier agents usually send previews to an external AI provider. Hidden assets and assets in the [locked folder](/features/locked-folder.md) are never handed over, Immich processes them itself.
:::

## What carrier can replace

- **OCR** works with any agent that can look at images. Positions of the text are less exact than those of the built-in models.
- **Smart Search** and **Face Detection** need embeddings, which language models do not produce. A workflow can only take them over if it calls an embedding model. The embeddings must come from the model that is configured in the machine learning settings, because Immich still encodes search queries with the machine learning container. Keep both on the built-in jobs otherwise.
- **Other jobs** run outside of Immich, so a workflow for them needs its own access to the files.

The machine learning settings still apply: a feature that is disabled there is not executed by carrier either.

## Setup

1. Set `WEBHOOK_SECRET` of carrier to a random value with at least 32 characters. If Immich has a private address, add its host to `EGRESS_ALLOWED_INTERNAL_HOSTS`.
2. Create the data source, the agent and the workflow from [`misc/carrier`](https://github.com/immich-app/immich/tree/main/misc/carrier) in carrier. Change `base_url` of the data source and the runner of the agent to yours.
3. In Immich, enter the URL of carrier, the same secret, and the URL under which carrier reaches Immich. Then select the mode.
4. Upload a photo, or start the OCR job for missing assets, and watch the run in carrier.

A job occupies its queue slot until the workflow returns a result, so the job concurrency limits how many workflows run at the same time. The configuration alone decides who executes a job: when carrier cannot be reached, fails or exceeds the timeout, the job fails and is not executed by Immich.

:::tip
Every photo starts one agent run. Try it with a few photos before you start the job for the whole library.
:::

## Writing a workflow

Immich starts a workflow with a signed request to `/api/v1/webhooks/<workflow ID>`:

```json
{
  "request": "Immich job Ocr",
  "id": "6f0c…",
  "name": "Ocr",
  "queue": "ocr",
  "asset": { "id": "0b1d…", "type": "IMAGE", "originalFileName": "photo.jpg" },
  "preview": { "ticket": "eyJ…", "url": "https://immich.example.com/api/carrier/previews/eyJ…" },
  "callback": { "url": "https://immich.example.com/api/carrier/results/eyJ…" }
}
```

`preview` is missing when there is no preview yet, and `asset` is missing for the database backup. Jobs of the workflow queue also have `workflow` with the ID, name and trigger of the Immich workflow. The URLs contain tickets that are only valid for this job and expire after the timeout.

The workflow returns its result with a `POST` request to the callback URL:

| Field       | Description                                                                                                                                                           |
| :---------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status`    | `success`, `skipped` or `failed`                                                                                                                                      |
| `error`     | Reason for `failed`                                                                                                                                                   |
| `asset`     | Optional `description` and `tags` for the asset. A description is only stored if the asset has none. Tags are ignored for Immich workflows that are triggered by tags |
| `ocr`       | Required for OCR: a list of `text`, `box` (`x1,y1,…,x4,y4` clockwise from the top left, from 0 to 1), and optionally `boxScore` and `textScore`                       |
| `embedding` | Required for Smart Search: the CLIP embedding as a list of numbers                                                                                                    |
| `faces`     | Required for Face Detection: `imageWidth`, `imageHeight` and `items` with `boundingBox` (`x1`, `y1`, `x2`, `y2` in pixels), `embedding` (512 numbers) and `score`     |

Return `failed` in `on_finish` of the workflow, as the example does. Otherwise Immich notices a failed run only after the timeout. Check that `on_finish` is still there after saving the workflow: the YAML editor of Carrier Bridge can drop it.
