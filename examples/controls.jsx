export const styles = `
:root { --pad: 12px; --accent: #60f3d0; }
.wrap {width:calc(100% - var(--pad) * 2); height:50%; left:var(--pad); top:12px}
.key { width:100%; height:calc(50% - 4px); background-color:var(--accent);color:#112233; }
.key:active { background-color:var(--pressed, #B5E5FF); }
`;
export default function App() {
  const [count, setCount] = useState(0);
  const [level, active] = useChannel('sensor.level', { initial: 50, previewStep: 5 });
  const [pressed, received] = useChannel('gpio.key', { initial: 0 });
  return (
    <screen>
      <div className="wrap">
        <button id="increment" className="key" onClick={() => setCount(count + 1)}>
          <lv-icon
            style="left:12px;top:50px;width:16px;height:16px"
            bitmap="000000000000000000000000000000000000000000000000000000000000000000000000000000ffff0000000000000000000000000000ffff0000000000000000000000000000ffff0000000000000000000000000000ffff0000000000000000000000000000ffff000000000000000000ffffffffffffffffffffffff00000000ffffffffffffffffffffffff000000000000000000ffff0000000000000000000000000000ffff0000000000000000000000000000ffff0000000000000000000000000000ffff0000000000000000000000000000ffff000000000000000000000000000000000000000000000000000000000000000000000000000000"
            tint="#112233"
          />
          {count}
        </button>
        <label style="top:125px">{level}</label>
        <label style="top:160px">{pressed}</label>
      </div>
    </screen>
  );
}
