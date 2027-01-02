export default function App() {
  const [active, setActive] = useState(false);
  return (
    <screen>
      {active ? (
        <label style="left:160px; top:140px">Working</label>
      ) : (
        <label style="left:160px; top:140px">Ready</label>
      )}
      {active && <arc value={75} style="left:180px; top:180px" />}
      <button
        style="left:160px; top:340px; width:160px; height:56px"
        onClick={() => setActive(!active)}
      >
        {active ? 'Pause' : 'Start'}
      </button>
    </screen>
  );
}
