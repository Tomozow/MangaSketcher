import { publicUrl } from '@/src/web/publicUrl';

export async function navigateHomeAfterCheckpoint(
  checkpoint: () => Promise<void>,
  push: (path: string) => void,
): Promise<boolean> {
  try {
    await checkpoint();
    push(publicUrl('/'));
    return true;
  } catch {
    return false;
  }
}
