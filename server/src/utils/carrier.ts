import { SystemConfig } from 'src/dtos/config.dto.js';
import { CarrierExecutor, JobName } from 'src/enum.js';
import { isOcrEnabled } from 'src/utils/misc.js';

export type CarrierQueue = keyof SystemConfig['carrier']['jobs'];

const carrierQueues: Partial<Record<JobName, CarrierQueue>> = {
  [JobName.Ocr]: 'ocr',
  [JobName.WorkflowAssetTrigger]: 'workflow',
  [JobName.AssetExtractMetadata]: 'metadataExtraction',
  [JobName.AssetGenerateThumbnails]: 'thumbnailGeneration',
  [JobName.AssetEncodeVideo]: 'videoConversion',
  [JobName.DatabaseBackup]: 'backupDatabase',
};

export const carrierPhotoQueues = new Set<CarrierQueue>(['ocr', 'workflow']);

export const getCarrierJob = ({ carrier, machineLearning }: SystemConfig, name: JobName) => {
  const queue = carrierQueues[name];
  if (!queue || carrier.jobs[queue].executor !== CarrierExecutor.Carrier) {
    return;
  }

  if (queue === 'ocr' && !isOcrEnabled(machineLearning)) {
    return;
  }

  return { queue, target: carrier.jobs[queue] };
};
