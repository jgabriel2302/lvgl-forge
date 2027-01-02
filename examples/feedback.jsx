export const styles = `
  .start { width: 180px; height: 54px; background-color: #60F3D0; color: #06202A; }
  .start:hover { background-color: #9BFFE7; }
  .start:active { background-color: #14796B; color: #FFFFFF; }
  .start:focus-visible { border-width: 3px; border-color: #FFFFFF; }
`;

export default function App() {
  return (
    <screen width={480} height={480} shape="round">
      <button className="start" placement="center" data-action="start">Start</button>
    </screen>
  );
}
