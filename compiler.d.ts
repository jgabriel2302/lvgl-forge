/** Build-time compiler API. For UI globals and forge:* modules, include device-forge/types. */
export interface BuildResult {
  root: object;
  code: string;
  header: string;
  modules?: Record<string, string>;
  actions: string[];
  fonts: number[];
}
export function parse(
  source: string,
  loadModule?: (file: string) => string | undefined,
  filename?: string,
): object;
export function compile(
  source: string,
  loadModule?: (file: string) => string | undefined,
  filename?: string,
  config?: { modular?: boolean; memory?: object },
): BuildResult;
export function preview(
  root: object,
  options?: {
    peripherals?: object[];
    controls?: boolean;
    simulation?: object;
    projectFile?: string;
  },
): string;
