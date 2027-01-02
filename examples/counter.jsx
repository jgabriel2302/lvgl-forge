export default function Counter() {
  const [count, setCount] = useState(0);
  return (
    <screen>
      <label style="left:100px; top:40px">{count}</label>
      <arc style="left:180px; top:180px" value={count} />
      <button
        style="left:50px; top:340px; width:160px; height:56px"
        onClick={() => setCount(count + 1)}
      >
        Add
      </button>
      <button style="left:270px; top:340px; width:160px; height:56px" onClick={() => setCount(0)}>
        Reset
      </button>
    </screen>
  );
}
