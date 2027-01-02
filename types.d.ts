// Editor signatures. The compiler validates the supported subset independently.
declare namespace JSX {
  interface Element {}
  interface IntrinsicElements {
    screen: { width: number; height: number; style?: string; shape?: 'round' | 'rect' };
    arc: { style?: string; size?: number; thickness?: number; value: number };
    label: { style?: string };
    button: { style?: string; onClick: () => void };
  }
}
declare function useState<T>(initial: T): [T, (next: T | ((previous:T)=>T)) => void];
declare function useStorage(key: string, initial: string): [string, (next: string) => void];
declare function useStorage(key: string, initial: number): [number, (next: number) => void];
declare function useStorage(key: string, initial: boolean): [boolean, (next: boolean) => void];
declare function createStore<T>(initial: T): T;
declare function useStore<T>(store: T): T & { set(fields: Partial<T>): void };
declare function defineService<T>(name: string, contract: T): T;
declare function command<I, O>(): (value: I) => Promise<O>;
declare function useEncoder(name: string, options: { onRotate(delta: number): void }): void;
declare function dispatch(name: string, value?: number): void;
declare function cancelRequest(): void;
declare function useEffect(fn: () => void | (() => void), deps: readonly unknown[]): void;
declare function setTimeout(fn: () => void, ms: number): number;
declare function clearTimeout(timer: number): void;
declare function useAnimation(value: number, ms: number): number;
declare function useMemo<T>(calc: () => T, deps: readonly unknown[]): T;
declare function useRef<T>(initial: T): { current: T };
declare function useTimeout(fn: () => void, ms: number, deps?: readonly unknown[]): void;
declare function useInterval(fn: () => void, ms: number, deps?: readonly unknown[]): void;
declare function useDebounce<T extends number | boolean>(value: T, ms: number): T;
declare function useFocusEffect(path: string, fn: () => void): void;

// Compile-time declaration. Native code is linked by the firmware build, never run in preview.
type NativeBindings = { [name: string]: string };
declare function importNative(path: string, bindings: {
  request?: NativeBindings;
  dispatch?: NativeBindings;
  delta?: NativeBindings;
  textStorage?: NativeBindings;
  storage?: NativeBindings;
  cancel?: string;
  policy?: { [name: string]: (...args: never[]) => number | boolean };
}): void;

// A GET descriptor compiled to a bounded URL builder and a transport callback.
declare function defineHttp(name: string, options: {
  timeoutMs?: number;
  deadlineMs?: number;
  minIntervalMs?: number;
  redirects?: number; redirectDomain?: string; uuidParams?: readonly string[];
  userAgent?: string;
  group?: string;
  dependsOn?: string;
} & ({ url: string; origins?: never; suffix?: never } |
     { origins: readonly string[]; pathPrefix?: string; pathExtensions?: readonly string[]; suffix?: string; url?: never })): void;
declare function useChannel(name: string, options: {type:"boolean"}): boolean;

type ForgeHttpFactory = typeof defineHttp;
type ForgeEventEmit = typeof dispatch;
type ForgeEventChannel = typeof useChannel;
declare module 'forge:http' {
  export const defineHttp: ForgeHttpFactory;
}
declare module 'forge:events' {
  export const dispatch: ForgeEventEmit;
  export const useChannel: ForgeEventChannel;
}
declare module 'forge:path' {
  export function join(root: string, ...segments: string[]): string;
}
declare module 'forge:fs' {
  export function readFile(file: string, output: Uint8Array): boolean;
  export function writeFile(file: string, input: Uint8Array): boolean;
  export function rename(from: string, to: string): boolean;
  export function unlink(file: string): boolean;
}

declare module 'forge:http' {
  export function get(name:string,...parameters:string[]): Promise<boolean>;
}
declare module 'forge:json' {
  export function defineJson(name:string, schema:{list:string; fields:readonly string[]; first?:boolean; range?:readonly [string,number,number]}):void;
  export function selectJson(name:string,...filters:string[]):boolean;
  export function selectedText():string;
}
declare module 'forge:buffer' {
  export function byteLength(data:Uint8Array,min:number,max:number): boolean;
  export function hasPrefix(data:Uint8Array,pattern:readonly number[]):boolean;
  export function hasSuffix(data:Uint8Array,pattern:readonly number[]):boolean;
}
declare module 'forge:stream' {
  export interface ByteStream { readonly capacity:number; readonly used:number }
  export function appendChunk(target:ByteStream,data:Uint8Array):boolean;
}

declare module 'forge:http' {
  export interface RequestInit {
    method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';
    headers?: Readonly<Record<string, string>>;
    body?: string;
    group?: string;
    dependsOn?: string;
    timeoutMs?: number;
    deadlineMs?: number;
    minIntervalMs?: number;
    redirects?: number; redirectDomain?: string; uuidParams?: readonly string[];
    userAgent?: string;
  }
  export type Request = RequestInit & (
    { url: string; origins?: never; suffix?: never } |
    { origins: readonly string[]; pathPrefix?: string; pathExtensions?: readonly string[]; suffix?: string; url?: never }
  );
  export const Request: { new (url: string, init?: RequestInit): Request };
  export interface Response {
    readonly ok: boolean;
    readonly statusCode: number;
    readonly status: number;
    text(): Promise<string>;
    body(): Promise<Uint8Array>;
    json<T = unknown>(): Promise<T>;
    json(schema: string, ...filters: string[]): Promise<boolean>;
  }
  export function fetch(request: Request, options?: {
    params?: Readonly<Record<string, string>>;
    body?: string | Uint8Array;
  }): Promise<Response>;
}

declare module 'forge:text' {
  export function normalizeText(value: string, rules: {trim?: true; cutAt?: readonly string[]; removeSuffixes?: readonly string[]}): string;
}

declare module 'forge:packet' {
  export function u8(bytes: Uint8Array, offset: number): number;
  export function u16le(bytes: Uint8Array, offset: number): number;
  export function u32le(bytes: Uint8Array, offset: number): number;
  export function matchBytes(bytes: Uint8Array, offset: number, expected: Uint8Array): boolean;
  export function textEquals(bytes: Uint8Array, literal: string): boolean;
  export function latinText(bytes: Uint8Array): string;
}


declare module 'forge:hardware' {
  export function gpioRead(resource: string): number;
  export function gpioWrite(resource: string, value: boolean): boolean;
  export function adcRead(resource: string): number;
  export function pwmWrite(resource: string, duty: number): boolean;
  export function i2cRead(resource: string, address: number, register: number): number;
  export function i2cWrite(resource: string, address: number, register: number, value: number): boolean;
  export function spiTransfer(resource: string, value: number): number;
}
declare module 'forge:math' {
  export function min(a: number, b: number): number;
  export function max(a: number, b: number): number;
  export function abs(value: number): number;
  export function clamp(value: number, lower: number, upper: number): number;
}

declare module 'forge:tasks' {
  export type Task<T, Schedule extends { everyMs: number; stackBytes: number; priority: number } | undefined = undefined> = T;
}

declare module 'forge:service' {
  export abstract class ForgeService {}
  export function useService<T extends ForgeService>(service: new (...args: any[]) => T): T;
  export function persist(key: string, value: number): number;
  export function persist(key: string, value: string): string;
  export function persist(key: string, value: boolean): boolean;
  export abstract class ForgeRules {}
  export abstract class ForgeWorkflow<T = never> { protected readonly device: T; }
  export abstract class ForgeWorker {}
  export function definePolicies(map: Record<string, (...args: any[]) => number | boolean>): void;
}

declare function setInterval(callback: () => void, ms: number): number;
declare function clearInterval(timer: number): void;
