import { type Task } from 'forge:tasks';
import {
  gpioRead,
  gpioWrite,
  adcRead,
  pwmWrite,
  spiTransfer,
  i2cRead,
  i2cWrite,
} from 'forge:hardware';
import { clamp, abs, min, max } from 'forge:math';

export function useLevel() {
  const [level, setLevel] = useStorage('level', 0);
  return { level, setLevel };
}
interface Board {}
export function sample(ctx: Task<Board>, threshold: number): number {
  const raw = adcRead('sensor');
  const pressed = gpioRead('button');
  gpioWrite('led', raw > threshold && pressed === 1);
  pwmWrite('motor', clamp(abs(raw), 0, 255));
  const value = i2cRead('bus', 64, 1);
  if (value < 0) return -1;
  if (!i2cWrite('bus', 64, 2, value)) return -1;
  return spiTransfer('display', max(0, min(255, value)));
}
