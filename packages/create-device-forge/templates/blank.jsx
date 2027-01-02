export default function App() {
  const [active, setActive] = useState(false);
  return (
    <screen width={320} height={240} style="background-color:#102337">
      <label style="left:20px;top:52px;width:280px;text-align:center;color:#FFFFFF;font-size:24px">
        Device Forge
      </label>
      <button
        style="left:65px;top:120px;width:190px;height:56px;border-radius:28px;background-color:#50E0C1;color:#102337"
        onClick={() => setActive(!active)}
      >
        {active ? 'Ready' : 'Start'}
      </button>
    </screen>
  );
}
