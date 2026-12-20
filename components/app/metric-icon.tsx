const shapes = {
  works: <>
    <path d="M4 1h8v2h2v2h2v12H4z"/>
    <path fill="#fff" d="M6 3h5v4h3v8H6z"/>
    <path fill="#ffbc42" d="M12 3h2v2h-2z"/>
    <path d="M7 9h6v1H7zm0 3h5v1H7z"/>
  </>,
  revenue: <>
    <path d="M2 4h3V3h4V2h5v3h2v2h1v8h-2v1H2V15H1V5h1z"/>
    <path fill="#ffe08a" d="M3 7h12v7H3zM7 5V4h5v1z"/>
    <path d="M11 9h6v4h-6z"/><path fill="#fff" d="M12 10h2v2h-2z"/>
  </>,
  settled: <>
    <path d="M6 1h6v1h2v2h2v2h1v6h-1v2h-2v2h-2v1H6v-1H4v-2H2v-2H1V6h1V4h2V2h2z"/>
    <path fill="#fff" d="M4 9h2v1h1v1h1V9h2V7h2V5h2v3h-2v2h-2v2H8v2H7v-1H5v-2H4z"/>
  </>,
  pending: <>
    <path d="M3 1h12v2h-1v3h-2v2h-2v2h2v2h2v3h1v2H3v-2h1v-3h2v-2h2V8H6V6H4V3H3z"/>
    <path fill="#fff" d="M6 3h6v2h-2v2H8V5H6zm2 8h2v2h2v2H6v-2h2z"/>
    <path fill="#ffc14f" d="M7 4h4v1H7zm0 10h4v1H7z"/>
  </>
};
export function MetricIcon({kind}:{kind:keyof typeof shapes}) {
  return <svg className="metric-icon" width="32" height="32" viewBox="0 0 18 18" fill="currentColor" shapeRendering="crispEdges" aria-hidden="true">{shapes[kind]}</svg>;
}
