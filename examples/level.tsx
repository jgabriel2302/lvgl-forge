import { ForgeService, useService, persist } from 'forge:service';

class Steps extends ForgeService {
  size = 5;
}

class Level extends ForgeService {
  value = persist('level', 50);
  ready = false;
  constructor(private readonly steps: Steps) {
    super();
  }
  onInit() {
    this.ready = true;
  }
  private clamp(n: number) {
    return Math.min(100, Math.max(0, n));
  }
  adjust(direction: number) {
    this.value = this.clamp(this.value + this.steps.size * direction);
  }
  reset() {
    this.value = 50;
  }
}

export default function App() {
  const level = useService(Level);
  return (
    <screen width={320} height={240}>
      <label style="left:40px;top:24px;width:240px;height:40px;text-align:center;font-size:24px">
        {level.value}
      </label>
      <button
        style="left:32px;top:82px;width:120px;height:54px;border-radius:27px"
        onClick={() => level.adjust(1)}
      >
        Up
      </button>
      <button
        style="left:168px;top:82px;width:120px;height:54px;border-radius:27px"
        onClick={() => level.adjust(-1)}
      >
        Down
      </button>
      <button
        style="left:32px;top:152px;width:256px;height:52px;border-radius:26px"
        onClick={level.reset}
      >
        Reset
      </button>
    </screen>
  );
}
