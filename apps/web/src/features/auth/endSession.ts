import { useDocumentViewerStore } from '@/features/document-viewer/stores/useDocumentViewerStore';
import { useChatStore } from '@/features/grounded-chat/stores/useChatStore';
import { setAccessToken } from '@/lib/api/session';
import { clearLocalDocuments } from '@/lib/localDocuments';
import { queryClient } from '@/lib/queryClient';
import { logoutOnServer } from './authApi';

// Tells the other tabs of this browser that the login ended, so they clear state too.
const AUTH_CHANNEL = 'counselflow-auth';
const LOGGED_OUT_MESSAGE = 'logged-out';

function channel(): BroadcastChannel | null {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(AUTH_CHANNEL);
}

/**
 * UC-03 step 6: clears all local session data and cached workspace state in this tab: the
 * in-memory access token, every cached query, the chat and PDF-viewer stores, and any PDFs an
 * earlier build kept in IndexedDB (approved: logout removes locally stored documents).
 */
export async function clearLocalSession(): Promise<void> {
  setAccessToken(null);
  queryClient.clear();
  useChatStore.getState().clearChat();
  useDocumentViewerStore.getState().resetViewer();
  try {
    await clearLocalDocuments();
  } catch {
    // A failure to delete local PDFs must not keep the user signed in.
  }
}

/** UC-03: ends the login on the server, clears this tab and tells the other tabs. */
export async function logout(): Promise<void> {
  try {
    await logoutOnServer();
  } catch {
    // Still clear locally: the cookies expire on their own and the session is unusable here.
  }
  await clearLocalSession();
  const bc = channel();
  bc?.postMessage(LOGGED_OUT_MESSAGE);
  bc?.close();
}

/** Runs `onLoggedOut` when another tab of this browser logs out. Returns an unsubscribe. */
export function onLogoutInAnotherTab(onLoggedOut: () => void): () => void {
  const bc = channel();
  if (!bc) return () => undefined;
  bc.onmessage = (event: MessageEvent) => {
    if (event.data === LOGGED_OUT_MESSAGE) onLoggedOut();
  };
  return () => bc.close();
}
