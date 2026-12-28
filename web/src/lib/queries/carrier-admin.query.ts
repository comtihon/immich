import { asMutation, queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import {
  CarrierConnectionState,
  connectCarrier,
  connectCarrierWithKey,
  disconnectCarrier,
  getCarrierStatus,
  rotateCarrierCredential,
  testCarrier,
  type CarrierStatusResponseDto,
} from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

const approvalPollInterval = 3000;

export const getCarrierStatusQuery = () =>
  queryOptions({
    queryKey: QueryKeys.adminCarrier(),
    queryFn: ({ signal }) => getCarrierStatus({ signal }),
    staleTime: 0,
    refetchInterval: ({ state }) =>
      state.data?.state === CarrierConnectionState.Pending ? approvalPollInterval : false,
  });

const setStatus = (status: CarrierStatusResponseDto) => {
  queryClient.setQueryData(getCarrierStatusQuery().queryKey, status);
  void queryClient.invalidateQueries({ queryKey: QueryKeys.chat() });
};

export const connectCarrierMutation = () =>
  asMutation(connectCarrier, {
    onSuccess: setStatus,
    meta: { error: { toast: 'errors.unable_to_connect_carrier' } },
  });

export const connectCarrierWithKeyMutation = () =>
  asMutation(connectCarrierWithKey, {
    onSuccess: setStatus,
    meta: { error: { toast: 'errors.unable_to_connect_carrier' } },
  });

export const disconnectCarrierMutation = () =>
  asMutation(disconnectCarrier, {
    onSuccess: setStatus,
    meta: { error: { toast: 'errors.unable_to_disconnect_carrier' } },
  });

export const rotateCarrierCredentialMutation = () =>
  asMutation(rotateCarrierCredential, {
    onSuccess: setStatus,
    meta: {
      success: { toast: 'admin.carrier_rotate_success' },
      error: { toast: 'errors.unable_to_replace_carrier_credential' },
    },
  });

export const testCarrierMutation = () =>
  asMutation(testCarrier, {
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QueryKeys.adminCarrier() }),
  });
