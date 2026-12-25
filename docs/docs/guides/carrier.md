# Carrier: agents for jobs and chat

[ai-agents-carrier](https://github.com/comtihon/ai-agents-carrier) runs AI agents, such as Claude or Codex, and workflows on your own machines. Connected with Immich it can

- take over jobs, for example reading the text in photos, and
- answer in a chat in which users find photos and albums, merge albums, or share an album.

Both are off until an administrator turns them on.

## Connect

You need a running carrier with at least one agent on a connected machine, or in a pool of machines.

1. Open _Administration > Carrier_, enter the address of carrier or of its user interface, and click _Connect_.
2. Immich shows a number and a link to carrier. Sign in there, compare the number, choose the agents that Immich may use, and approve.
3. Immich notices the approval by itself. Click _Test_ next to an agent to see whether it answers.

Carrier makes everything that Immich needs: a copy of each chosen agent that has no tools and no access to other data, a workflow for photos, and a workflow for the chat. There is nothing to configure by hand.

If carrier cannot be opened from your browser, create a connection key in carrier under _Administration > Apps_ and paste it under _Connect with a key_. The key works once and expires after an hour.

Immich calls carrier, never the other way round, so Immich does not have to be reachable for carrier. The credential stays on the Immich server and is not shown in the browser or in the configuration. _Replace credential_ makes a new one, _Disconnect_ removes the connection on both sides.

## Jobs

For each job, choose whether Immich or carrier runs it, and for carrier the workflow, the agent and the model.

- **OCR** reads the text in photos, and writes a description for photos that have none. Positions of the text are less exact than those of the built-in models.
- **Workflows** hands the workflows of users to carrier.
- **Background jobs** (metadata, thumbnails, transcoding, database dump) are for experts. Carrier replaces the job completely, only gets the preview of a photo, and cannot write files of Immich. They need a workflow of your own.

Smart search, face detection and duplicate detection always use machine learning, because they need embeddings that agents cannot make.

The configuration alone decides who runs a job. When carrier cannot be reached, fails, or exceeds the timeout, the job fails and Immich does not run it instead. This also applies after you disconnect carrier, so set the jobs back to Immich first.

:::danger
Agents usually send the preview of a photo to an external AI provider. Hidden assets and assets in the [locked folder](/features/locked-folder.md) are never sent, Immich processes them itself.
:::

:::tip
Every photo starts one agent run. Try it with a few photos before you start the job for the whole library.
:::

### Your own workflow

A workflow gets `job`, `queue`, `asset` and, for workflows of users, `workflow` as input, and the preview as image. Its output can have

| Field         | Description                                                                             |
| :------------ | :-------------------------------------------------------------------------------------- |
| `lines`       | Text for OCR: a list of `text` and `box` (`left`, `top`, `right`, `bottom` from 0 to 1) |
| `description` | Description, only stored if the asset has none                                          |
| `tags`        | Names of tags to add. They are ignored for workflows that are triggered by a tag        |

Copy the workflow that carrier made for Immich as a start, and allow Immich to use the copy in carrier under _Administration > Apps_.

## Chat

Turn the chat on under _Administration > Carrier_. While carrier is reachable, users see a chat icon at the bottom of their pages.

- The assistant works with the permissions of the user who is chatting. The Immich server looks things up and makes changes, the agent only suggests them and never gets a credential of Immich.
- It can create, rename, delete, merge and share albums, and add photos to albums or remove them. Before each change Immich shows what will happen and who is affected, and waits for the user to confirm.
- It cannot delete photos or videos, empty the trash, or see the locked folder.
- When albums are merged, all photos are first added to the target album and checked, and only then is the other album removed.
- The conversation is kept in memory for an hour after the last message, and is lost when the server restarts.

:::info
What users write, and the names, places and descriptions that the assistant looks up for them, is sent to carrier and to the AI provider of the agent. The person who approved the connection can read these runs in carrier.
:::
