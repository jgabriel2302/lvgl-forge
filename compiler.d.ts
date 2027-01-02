/** Build-time compiler API. For UI globals and forge:* modules, include device-forge/types. */
export interface HardwareConfig {
  profile: 'esp32-s3' | 'uno' | 'rp2040';
  resources: Record<
    string,
    | { type: 'input' | 'output' | 'adc' | 'pwm'; pin: number }
    | { type: 'i2c'; sda: number; scl: number; hz: number }
    | {
        type: 'spi';
        sck: number;
        mosi: number;
        miso: number;
        cs: number;
        mode: 0 | 1 | 2 | 3;
        hz: number;
      }
  >;
}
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
  config?: { modular?: boolean; memory?: object; hardware?: HardwareConfig; target?: string },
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
