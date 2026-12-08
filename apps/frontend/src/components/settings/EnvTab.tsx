import type { EnvConfig } from '../../hooks/useEnvConfig';
import { PathPicker, Row, s } from './layout';

// 設定ダイアログの「環境」タブ。この PC だけの設定で、下書きを [保存] で確定する。

export interface EnvTabProps {
  draftEnv: EnvConfig;
  setEnv:   <K extends keyof EnvConfig>(key: K, value: EnvConfig[K]) => void;
}

export function EnvTab({ draftEnv, setEnv }: EnvTabProps) {
  return (
    <table style={s.table}>
      <tbody>
        <Row label="ログ保存先">
          <PathPicker
            value={draftEnv.logDir}
            onPick={() => window.electronAPI?.openDirectory()}
            onChange={v => setEnv('logDir', v)}
          />
        </Row>
        <Row label="Python コマンド">
          <PathPicker
            value={draftEnv.pythonCommand}
            onPick={() => window.electronAPI?.openPythonExe()}
            onChange={v => setEnv('pythonCommand', v)}
          />
        </Row>
      </tbody>
    </table>
  );
}
