export default function App() {
  const [count, setCount] = useState(0);
  const [mode, setMode] = useStorage('mode', 'a');
  const ref = useRef(0);
  const recent = useDebounce(count, 50);
  const smooth = useAnimation(recent, 250);
  const double = useMemo(() => count * 2, [count]);
  function tick() {
    ref.current = ref.current + 1;
    setCount(ref.current);
    setMode('b');
  }
  useButton('key', { onClick: tick });
  useFocusEffect('/', tick);
  useEffect(() => dispatch('count.changed', count), [count]);
  return (
    <screen>
      <label>{smooth}</label>
      <label>{mode}</label>
      <label>{double}</label>
      <nav>
        <route path="/more">
          <label>More</label>
        </route>
      </nav>
    </screen>
  );
}
