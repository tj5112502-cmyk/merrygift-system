// Workers 开了 nodejs_compat，运行时有 AsyncLocalStorage；项目没装 @types/node，这里只声明用到的部分
declare module 'node:async_hooks' {
  export class AsyncLocalStorage<T> {
    run<R>(store: T, fn: () => R): R;
    getStore(): T | undefined;
  }
}
