import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { CarrierConnectionStateSchema } from 'src/enum.js';

const CarrierConnectionRequestSchema = z
  .object({
    url: z.string().describe('Address of carrier'),
    code: z.string().describe('Number that carrier shows as well while the connection is approved'),
    approveUrl: z.string().describe('Page of carrier on which the connection is approved'),
    expiresAt: z.string().describe('When the request expires'),
  })
  .meta({ id: 'CarrierConnectionRequestDto' });

const CarrierWorkflowSchema = z
  .object({
    id: z.string().describe('Workflow ID'),
    name: z.string().describe('Workflow name'),
    description: z.string().describe('Workflow description'),
    isEnabled: z.boolean().describe('Whether the workflow can be started'),
  })
  .meta({ id: 'CarrierWorkflowDto' });

const CarrierAgentSchema = z
  .object({
    id: z.string().describe('Agent ID'),
    name: z.string().describe('Agent name'),
    model: z.string().describe('Default model, empty if the agent decides'),
    models: z
      .array(
        z
          .object({ value: z.string().describe('Model ID'), name: z.string().describe('Model name') })
          .meta({ id: 'CarrierModelDto' }),
      )
      .describe('Models that the agent offers, empty until it ran once'),
    isOnline: z.boolean().describe('Whether the agent can work now'),
  })
  .meta({ id: 'CarrierAgentDto' });

export class CarrierStatusResponseDto extends createZodDto({
  state: CarrierConnectionStateSchema,
  request: CarrierConnectionRequestSchema.optional().describe('The connection that waits for approval'),
  url: z.string().optional().describe('Address of carrier'),
  uiUrl: z.string().optional().describe('Address of the user interface of carrier'),
  name: z.string().optional().describe('Name of this Immich in carrier'),
  ownerName: z.string().optional().describe('Who approved the connection in carrier'),
  connectedAt: z.string().optional().describe('When Immich was connected'),
  isReachable: z.boolean().describe('Whether carrier answers and accepts the connection'),
  error: z.string().optional().describe('Why carrier is not reachable or a request was not approved'),
  workflows: z.array(CarrierWorkflowSchema).describe('Workflows that Immich may start'),
  agents: z.array(CarrierAgentSchema).describe('Agents that Immich may use'),
}) {}

export class CarrierConnectDto extends createZodDto({
  url: z.url({ protocol: /^https?$/ }).describe('Address of carrier or of its user interface'),
}) {}

export class CarrierConnectKeyDto extends createZodDto({
  key: z.string().trim().startsWith('carrier_').max(4000).describe('Connection key made in carrier'),
}) {}

export class CarrierTestDto extends createZodDto({
  agentId: z.string().describe('Agent to test, empty for the default'),
  model: z.string().describe('Model to test, empty for the default'),
}) {}

export class CarrierTestResponseDto extends createZodDto({
  isSuccessful: z.boolean().describe('Whether the agent answered'),
  error: z.string().optional().describe('Why the test failed'),
  durationMs: z.int().min(0).describe('How long the answer took'),
}) {}

const relative = z.number().transform((value) => Math.min(Math.max(value, 0), 1));

export const CarrierPhotoOutputSchema = z.object({
  description: z.string().trim().max(10_000).nullish(),
  tags: z.array(z.string().trim().min(1).max(200)).max(50).nullish(),
  lines: z
    .array(z.object({ text: z.string(), box: z.tuple([relative, relative, relative, relative]) }))
    .max(5000)
    .nullish(),
});

export type CarrierPhotoOutput = z.infer<typeof CarrierPhotoOutputSchema>;
