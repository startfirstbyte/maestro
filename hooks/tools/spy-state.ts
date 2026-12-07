import type { TestBody } from 'claude-code/testing'

// $ của test không có noun `state`: xem giá trị plugin ghi bằng hook state.set,
// đặt sẵn giá trị plugin chỉ đọc bằng hook state.get.
export function spyState(on: Parameters<TestBody>[1]) {
  const written = new Map<string, unknown>()
  const seeded = new Map<string, unknown>()
  on('state.get', (_, e, next) =>
    seeded.has(e.key) ? { value: { value: seeded.get(e.key), version: 0 } } : next(e),
  )
  on('state.set', (_, e, next) => {
    written.set(e.key, e.value)

    return next(e)
  })

  return {
    seed: (key: string, value: unknown) => void seeded.set(key, value),
    // Atom có `shape` được cất trong một phong bì { shape, value }.
    get: <T>(key: string) => {
      const value = written.get(key)

      return (
        value !== null && typeof value === 'object' && 'shape' in value
          ? (value as unknown as { value: T }).value
          : value
      ) as T
    },
  }
}
