import { createZodDto } from '@immich/nestjs-standard-schema/zod';
import z from 'zod';
import { CarrierJobResultStatus } from 'src/enum.js';

const CarrierOcrLineSchema = z.object({
  text: z.string().min(1),
  box: z
    .array(z.number().min(0).max(1))
    .length(8)
    .describe('Corners as x1,y1,...,x4,y4 clockwise from the top left, relative to the image size'),
  boxScore: z.number().min(0).max(1).default(1),
  textScore: z.number().min(0).max(1).default(1),
});

const CarrierFaceSchema = z.object({
  boundingBox: z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() }),
  embedding: z.array(z.number()).min(1),
  score: z.number().min(0).max(1),
});

const CarrierJobResultSchema = z.object({
  status: z.enum(CarrierJobResultStatus),
  error: z.string().max(2000).optional(),
  asset: z
    .object({
      description: z.string().trim().max(10_000).optional(),
      tags: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
    })
    .optional(),
  ocr: z.array(CarrierOcrLineSchema).max(5000).optional(),
  embedding: z.array(z.number()).min(1).optional(),
  faces: z
    .object({
      imageWidth: z.int().min(1),
      imageHeight: z.int().min(1),
      items: z.array(CarrierFaceSchema).max(1000),
    })
    .optional(),
});

export type CarrierJobResult = z.infer<typeof CarrierJobResultSchema>;

export class CarrierJobResultDto extends createZodDto(CarrierJobResultSchema) {}

export class CarrierTicketParamDto extends createZodDto({
  ticket: z.jwt({ alg: 'HS256' }),
}) {}
