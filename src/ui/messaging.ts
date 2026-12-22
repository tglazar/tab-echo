import { t } from '../shared/i18n';
import type { ExtensionMessage, ExtensionResponse } from '../shared/types';

export async function sendExtensionMessage<T>(message: ExtensionMessage): Promise<T> {
  const response = (await chrome.runtime.sendMessage(message)) as ExtensionResponse<T> | undefined;
  if (!response) {
    throw new Error(t('error.noBackgroundResponse'));
  }
  if (!response.ok) {
    throw new Error(response.error);
  }
  return response.data;
}
