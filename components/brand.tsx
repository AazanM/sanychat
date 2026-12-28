export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand" role="img" aria-label="SanyChat">
      <svg aria-hidden="true" viewBox="0 0 88 38" width="88" height="38">
        <svg
          x="0"
          y="10"
          width="48"
          height="24"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="235 333 784 392"
          shapeRendering="crispEdges"
        >
          <rect x="235" y="333" width="68" height="182" fill="currentColor" />
          <rect x="951" y="333" width="68" height="182" fill="currentColor" />
          <rect x="303" y="396" width="66" height="54" fill="currentColor" />
          <rect x="885" y="396" width="66" height="54" fill="currentColor" />
          <rect x="369" y="450" width="87" height="65" fill="currentColor" />
          <rect x="798" y="450" width="87" height="65" fill="currentColor" />
          <rect x="303" y="515" width="214" height="73" fill="currentColor" />
          <rect x="737" y="515" width="214" height="73" fill="currentColor" />
          <rect x="349" y="588" width="126" height="44" fill="currentColor" />
          <rect x="779" y="588" width="126" height="44" fill="currentColor" />
          <rect x="303" y="450" width="66" height="65" fill="#1BB1F0" />
          <rect x="885" y="450" width="66" height="65" fill="#1BB1F0" />
          <rect x="606" y="620" width="42" height="105" fill="currentColor" />
          <rect x="573" y="655" width="107" height="36" fill="currentColor" />
        </svg>
        <g transform="translate(54 1) rotate(7 16 16)">
          <path fill="#CCE84B" d="M16 1C5 1 0 6 0 15c0 6 3 10 8 12l-2 5q0 2 2 1l8-5q16 0 16-13T16 1Z" />
          <path
            stroke="#111"
            strokeWidth="2.5"
            strokeLinecap="round"
            fill="none"
            d="M10 11v2m12-2v2M12 18q4 5 8 0"
          />
        </g>
      </svg>
      {!compact && 'SanyChat'}
    </span>
  );
}
