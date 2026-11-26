import { Component, type ReactNode } from 'react';
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <main style={{minHeight:'100vh',display:'grid',placeItems:'center',background:'var(--brand-wash)',padding:24,fontFamily:'Segoe UI, sans-serif'}}><section style={{maxWidth:460,background:'white',padding:36,borderRadius:20}}><h1>No pudimos abrir esta vista</h1><p>Recarga la aplicación para volver a intentarlo. Tus ventas guardadas se conservarán.</p><button style={{background:'var(--brand)',color:'var(--brand-ink)',border:0,padding:'12px 20px',borderRadius:8,cursor:'pointer'}} onClick={()=>window.location.reload()}>Volver a abrir</button></section></main>;
    return this.props.children;
  }
}
