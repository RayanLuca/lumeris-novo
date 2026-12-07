const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const appDir = path.resolve(__dirname, '..', 'app-financeiro');
const configPath = path.join(appDir, 'configuracao.json');
const localDataDir = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'LumerisFinanceiroIntegrado',
);

fs.mkdirSync(localDataDir, { recursive: true });

if (!fs.existsSync(configPath)) {
  fs.writeFileSync(
    configPath,
    `${JSON.stringify({
      porta: 8765,
      abrir_navegador: false,
      caminho_banco: null,
      pasta_backup: null,
      backups_a_manter: 40,
      acesso_rede: false,
      pasta_xml_notas: null,
      pasta_projetos: null,
      pasta_sistema_drive: null,
    }, null, 2)}\n`,
    'utf8',
  );
}

const env = {
  ...process.env,
  LUMERIS_DB: path.join(localDataDir, 'lumeris.db'),
  LUMERIS_BACKUP: path.join(localDataDir, 'backups'),
  LUMERIS_DEV_EMBED: '1',
};
const entry = path.join(appDir, 'backend', 'main.py');
const candidates = process.platform === 'win32'
  ? [['py', ['-3', entry]], ['python', [entry]]]
  : [['python3', [entry]], ['python', [entry]]];

let child;

function start(index) {
  if (index >= candidates.length) {
    console.error('Python 3.9 ou superior é necessário para iniciar o Financeiro completo.');
    process.exitCode = 1;
    return;
  }

  const [command, args] = candidates[index];
  child = spawn(command, args, {
    cwd: appDir,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });

  let started = false;
  child.once('spawn', () => {
    started = true;
  });
  child.once('error', (error) => {
    if (!started && error.code === 'ENOENT') {
      start(index + 1);
      return;
    }
    console.error(`Não foi possível iniciar o Financeiro completo: ${error.message}`);
    process.exitCode = 1;
  });
  child.once('exit', (code) => {
    if (started) process.exitCode = code ?? 1;
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (child && !child.killed) child.kill(signal);
  });
}

start(0);
