import { SystemConfig } from 'src/dtos/config.dto.js';
import { CarrierMode, JobName } from 'src/enum.js';
import {
  isDuplicateDetectionEnabled,
  isFacialRecognitionEnabled,
  isOcrEnabled,
  isSmartSearchEnabled,
} from 'src/utils/misc.js';

export type CarrierQueue = keyof SystemConfig['carrier']['workflows'];

const carrierQueues: Partial<Record<JobName, CarrierQueue>> = {
  [JobName.SmartSearch]: 'smartSearch',
  [JobName.AssetDetectFaces]: 'faceDetection',
  [JobName.Ocr]: 'ocr',
  [JobName.AssetDetectDuplicates]: 'duplicateDetection',
  [JobName.AssetExtractMetadata]: 'metadataExtraction',
  [JobName.AssetGenerateThumbnails]: 'thumbnailGeneration',
  [JobName.AssetEncodeVideo]: 'videoConversion',
  [JobName.DatabaseBackup]: 'backupDatabase',
  [JobName.WorkflowAssetTrigger]: 'workflow',
};

const aiQueues = new Set<CarrierQueue>(['smartSearch', 'faceDetection', 'ocr']);

const featureChecks: Partial<Record<CarrierQueue, (config: SystemConfig['machineLearning']) => boolean>> = {
  smartSearch: isSmartSearchEnabled,
  faceDetection: isFacialRecognitionEnabled,
  ocr: isOcrEnabled,
  duplicateDetection: isDuplicateDetectionEnabled,
};

export const getCarrierQueue = (name: JobName) => carrierQueues[name];

export const getCarrierWorkflowId = ({ carrier, machineLearning }: SystemConfig, queue: CarrierQueue) => {
  const isSelected = carrier.mode === CarrierMode.All || (carrier.mode === CarrierMode.Ai && aiQueues.has(queue));
  const isFeatureEnabled = featureChecks[queue]?.(machineLearning) ?? true;
  return isSelected && isFeatureEnabled ? carrier.workflows[queue] : '';
};
