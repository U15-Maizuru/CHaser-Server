import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { appWindowTitle, readAppLocation } from './lib/appMode';

// 複数のウィンドウ (対戦表示 / コントロール / 手動操作など) を並べたときに用途で見分けられるよう、
// index.html の既定タイトルをここで上書きする。Electron のウィンドウタイトルもこれに従う。
document.title = appWindowTitle(readAppLocation(window.location.search));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
