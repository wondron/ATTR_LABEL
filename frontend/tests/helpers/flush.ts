/** Drain a burst of microtasks, matching the old frontend test helper. */
export async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve()
  }
}
