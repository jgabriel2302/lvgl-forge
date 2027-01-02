export default function Dashboard() {
  const [level, setLevel] = useState(50);
  function decrease() {
    setLevel(level <= 5 ? 0 : level - 5);
  }
  function increase() {
    setLevel(level >= 95 ? 100 : level + 5);
  }
  return (
    <screen width={320} height={240} style="background-color:#102337">
      <label style="left:20px;top:14px;width:280px;text-align:center;color:#91C9CE;font-size:20px">
        Output level
      </label>
      <arc style="left:100px;top:52px" size={120} value={level} />
      <label style="left:110px;top:94px;width:100px;text-align:center;color:#FFFFFF;font-size:32px">
        {level}
      </label>
      <button
        style="left:30px;top:177px;width:120px;height:48px;border-radius:24px;background-color:#344F65"
        onClick={decrease}
      >
        -5
      </button>
      <button
        style="left:170px;top:177px;width:120px;height:48px;border-radius:24px;background-color:#51E2C2;color:#102337"
        onClick={increase}
      >
        +5
      </button>
    </screen>
  );
}
