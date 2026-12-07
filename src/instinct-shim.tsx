import React from 'react';
// Plain stand-ins for the Instinct page wrapper, so the app runs on any host.
export function FileCard(props: { children: React.ReactNode }) {
    return <div className="file-card" style={{ maxWidth: 720, margin: '0 auto', padding: '16px 10px 40px', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>{props.children}</div>;
}
export function FileRouter(props: { children: React.ReactNode }) { return <>{props.children}</>; }
