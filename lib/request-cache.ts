import * as React from "react";

/**
 * React `cache()`: memoises a server function for the lifetime of ONE request (Next's App Router ships the React
 * build that has it). Outside that runtime (unit tests under tsx with stable React 18) `cache` does not exist, so the
 * function runs uncached, which is still correct, only slower.
 */
type AnyFn = (...args: never[]) => unknown;
const reactCache = (React as unknown as { cache?: <T extends AnyFn>(fn: T) => T }).cache;
export function requestCache<T extends AnyFn>(fn: T): T {
  return reactCache ? reactCache(fn) : fn;
}
