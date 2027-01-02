import { device, session, clamp } from './logic.ts';
export default function App() {
  const [level, setLevel] = useStorage('level', 50);
  const model = useStore(session);
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState({ text: 'Ready' });
  const doubled = level * 2;
  function adjust(delta: number) {
    let next = level + delta * 5;
    next = clamp(next);
    if (level === next) return;
    setLevel(next);
    setVisible(true);
    dispatch('device.level', next);
  }
  useEncoder('dial', { onRotate: adjust });
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setVisible(false), 1500);
    return () => clearTimeout(timer);
  }, [visible, level]);
  async function apply() {
    model.set({ busy: true });
    try {
      const result = await device.apply(level);
      model.set({ saved: result });
      setStatus({ text: 'Applied' });
    } catch {
      setStatus({ text: 'Failed' });
    } finally {
      model.set({ busy: false });
    }
  }
  function stop() {
    cancelRequest();
    model.set({ busy: false });
  }
  return (
    <screen width={320} height={240}>
      <label style="left:20px;top:10px">{level}</label>
      <label style="left:100px;top:10px">{doubled}</label>
      <label style="left:200px;top:10px">{model.saved}</label>
      <button style="left:20px;top:60px;width:120px;height:48px" onClick={apply}>
        Apply
      </button>
      <button style="left:160px;top:60px;width:120px;height:48px" onClick={stop}>
        Cancel
      </button>
      <label style="left:20px;top:130px">{model.busy ? 'Pending' : status.text}</label>
      {visible && <label style="left:20px;top:180px">Adjusting</label>}
    </screen>
  );
}
