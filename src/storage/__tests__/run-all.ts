// ストレージのテストだけを実行してランナーを閉じる。
async function main() {
  const { startVitest } = await import('vitest/node');
  const runner = await startVitest('test', ['src/storage/__tests__'], { watch: false });
  await runner?.close();
}

void main();
