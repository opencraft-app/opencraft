#!/usr/bin/env node
import { existsSync as existsSyncEntry, realpathSync as realpathSyncEntry } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { posix as posixPath } from 'node:path';
import { parseScriptTestSteps } from '../check/run-test-suite.mjs';

export const portableTargets = ['web-browser', 'electron-renderer', 'electron-host'];
const auditDirectories = ['.', 'runtime/dsh', 'apps/bridges/hermes'];
const websiteLogo = 'apps/workbench-web/public/opencraft-icon.svg';
const isWebsitePath = path => path.startsWith('website/');
function isExtensionDocPath(path) {
  return /^examples\/extensions\//.test(path)
    || path === 'tests/extensions/extension-example.test.ts'
    || path === 'docs/develop/extension-development.md'
    || path === 'docs/architecture/extensions/plugin-architecture.md'
    || path.startsWith('docs/architecture/extensions/')
    || path === 'CONTRIBUTING.md';
}
function isDocumentationPath(path) {
  return /^(docs|design|\.agents)\//.test(path)
    || /^taste\/.*\.md$/i.test(path)
    || /^[^/]+\.md$/i.test(path)
    || /(?:^|\/)(?:README|AGENTS)\.md$/i.test(path)
    || /^(LICENSE|NOTICE)(\.|$)/.test(path);
}

/**
 * Domain test suites eligible for internal PR quick checks.
 * Each entry's `id` corresponds to `npm run test:<id>` and a step in `build-matrix.yml`'s `quick-pr` job.
 * `patterns` map production source paths; test-file ownership is derived directly from `package.json` scripts
 * and `tests/suites/*.txt` manifests so edited test files always select the exact suite(s) that execute them.
 */
export const quickTestSuites = [
  {
    id: 'chat',
    patterns: [
      /^packages\/(?:chat-core|chat-document|chat-navigation|chat-runtime|chat-render-react|chat-render-web|composer-appserver|composer-core|composer-editor|timeline-host-native|timeline-host-web|timeline-react|timeline-render-react|timeline-virtualizer|bot-conversation|bot-conversation-appserver)\//,
      /^apps\/workbench-web\/src\/(?:components\/conversation|embedded-chat\/|runtime\/(?:conversation-|chat-)|queued-submission-presentation\.ts$|queue-operation-feedback\.ts$|submission-recovery-presentation\.ts$|timeline-viewport\.ts$|type-to-compose\.ts$)/,
    ],
  },
  {
    id: 'workbench:unit',
    needsChromium: true,
    patterns: [
      /^apps\/workbench-web\/src\/(?!i18n\/|styles\/)/,
      /^packages\/(?:workbench-runtime|workbench-panels|workbench-panels-react|browser-annotation|browser-appserver|browser-cdp|browser-core|browser-preview-bridge|remote-interaction|sidebar-layout|ui-preferences|chat-render-react|chat-render-web|chat-document|client-session)\//,
    ],
  },
  {
    id: 'agent-bridge',
    patterns: [
      /^apps\/(?:agent-bridge-host|claude-code-bridge|cursor-bridge|local-agent-host|opencraft-daemon)\//,
      /^packages\/agent-bridge-/,
      /^packages\/access-control\/src\/automation(?:-import|-ledger|-runtime)?\.ts$/,
      /^plugins\/(?:acp-engine|pi-bridge|builtin-agents)\//,
      /^runtime\/codex\//,
    ],
  },
  {
    id: 'appserver-client',
    patterns: [
      /^packages\/(?:appserver-client|appserver-protocol|appserver-replica|appserver-session|appserver-transport-|app-host-|host-recovery|client-session)\//,
      /^apps\/headless-server\/src\/(?:apphost-|session-socket-|websocket-heartbeat|headless-server|headless-application)/,
    ],
  },
  {
    id: 'startup',
    patterns: [
      /^apps\/(?:desktop|android|ios)\//,
      /^packages\/(?:packaged-workbench|client-product|web-update-protocol|mobile-bot-bridge|valdi-artifacts)\//,
      /^apps\/workbench-web\/(?:public\/|vite\.config|index\.html)/,
      /^apps\/headless-server\/src\/(?:serve-workbench-|workbench-web-server|web-asset-|web-deployment\/)/,
    ],
  },
  {
    id: 'extensions',
    patterns: [
      /^packages\/(?:extension-contract|extension-runtime|extension-react|runtime-plugin-host)\//,
      /^plugins\/(?:a2a|assets|thread-participants|thread-summary|image-editor)\//,
      /^apps\/workbench-web\/src\/runtime\/module-url-extension-loader\.ts$/,
      /^apps\/headless-server\/src\/(?:headless-extensions|headless-assets-|assets-|runtime-plugins)/,
    ],
  },
  {
    id: 'file-preview',
    patterns: [
      /^packages\/(?:file-preview-core|file-preview-web|blob-resources|image-processing)\//,
      /^plugins\/(?:office-preview|structured-preview)\//,
      /^apps\/headless-server\/src\/(?:html-file-previews|host-filesystem)/,
    ],
  },
  {
    id: 'controls',
    patterns: [
      /^packages\/(?:design-system|design-system-web|design-system-valdi)\//,
      /^apps\/workbench-web\/src\/styles\//,
    ],
  },
  {
    id: 'control-standards',
    patterns: [
      /^packages\/(?:design-system|design-system-web)\//,
      /^apps\/workbench-web\/src\/(?:styles\/|appearance-|fonts)/,
    ],
  },
  {
    id: 'i18n',
    patterns: [
      /^packages\/i18n\//,
      /^apps\/workbench-web\/src\/i18n\//,
    ],
  },
  {
    id: 'cli',
    patterns: [
      /^apps\/opencraft-cli\//,
    ],
  },
  {
    id: 'sandbox',
    patterns: [
      /^packages\/sandbox(?:|-node|-cloudflare|-e2b)\//,
      /^apps\/headless-server\/src\/sandbox-providers\.ts$/,
    ],
  },
  {
    id: 'connectors',
    patterns: [
      /^packages\/connector-/,
    ],
  },
  {
    id: 'tasks',
    patterns: [
      /^plugins\/tasks\//,
      /^apps\/headless-server\/src\/tasks-conversation-catalog\.mjs$/,
    ],
  },
  {
    id: 'schedules',
    patterns: [
      /^packages\/host-schedules\//,
      /^apps\/headless-server\/src\/project-automations\.mjs$/,
    ],
  },
  {
    id: 'cloud-desktop',
    patterns: [
      /^plugins\/cloud-desktop\//,
    ],
  },
  {
    id: 'mcp-apps',
    patterns: [
      /^packages\/mcp-apps\//,
      /^apps\/workbench-web\/src\/mcp-apps\//,
    ],
  },
  {
    id: 'shell-space',
    patterns: [
      /^packages\/workbench-panels(?:|-react)\//,
      /^apps\/workbench-web\/src\/panels\//,
    ],
  },
  {
    id: 'environments',
    patterns: [
      /^packages\/execution-environment\//,
      /^apps\/headless-server\/src\/(?:environment-|execution-environment-|host-environment-)/,
    ],
  },
  {
    id: 'desktop-login',
    patterns: [
      /^apps\/desktop\//,
    ],
  },
  {
    id: 'hunyuan-speech',
    patterns: [
      /^plugins\/voice-input\//,
      /^apps\/headless-server\/src\/speech-transcription-service\.mjs$/,
    ],
  },
  {
    id: 'hub-network',
    patterns: [
      /^packages\/hub-network\//,
    ],
  },
  {
    id: 'relay',
    patterns: [
      /^apps\/relay-server\//,
      /^packages\/relay-protocol\//,
      /^plugins\/relay-connect\//,
      /^apps\/headless-server\/src\/service-ingress\.mjs$/,
    ],
  },
  {
    id: 'actors',
    patterns: [
      /^packages\/(?:identity-core|owner-wake)\//,
      /^packages\/access-control\/src\/automation-ledger\.ts$/,
      /^apps\/headless-server\/src\/(?:thread-orchestration-|availability-notification)/,
    ],
  },
  {
    id: 'human-auth',
    patterns: [
      /^packages\/(?:access-control|http-exchange)\//,
      /^plugins\/(?:local-account|login-admission)\//,
      /^apps\/headless-server\/src\/(?:access-operator|account-routes|actor-ssh-key|headless-identity|human-login-page|installation-routes)/,
    ],
  },
  {
    id: 'identity-storage',
    needsSystemPackages: true,
    patterns: [
      /^packages\/execution-environment\//,
      /^apps\/headless-server\/src\/(?:git-|human-git-|remote-human-git-|personal-git-|account-model-defaults|thread-read-receipts|codex-environment-launch)/,
    ],
  },
  {
    id: 'codex-core',
    patterns: [
      /^apps\/codex-core\//,
      /^packages\/(?:codex-execution|thread-queue|account-pool-host|native-history-node|model-usage-policy|workspace-host)\//,
      /^apps\/headless-server\/src\/(?:codex-workspace-hooks|workspace-host-routes|workspaces\/)/,
    ],
  },
  {
    id: 'storage-ports',
    patterns: [
      /^packages\/(?:sql|document-storage|blob-storage|secret-storage|storage-cloudflare|indexeddb-storage)\//,
    ],
  },
  {
    id: 'sqlite-node',
    patterns: [
      /^packages\/(?:sql|sqlite-node|storage-node)\//,
      /^scripts\/admin\/storage\.ts$/,
      /^tests\/storage\/offline-ledger\.test\.ts$/,
      /^packages\/worker-owner\//,
      /^apps\/headless-server\/src\/(?:server-core-worker|server-core-domains|assembly\/)/,
    ],
  },
  {
    id: 'electron-launch',
    patterns: [
      /^apps\/desktop\//,
    ],
  },
  {
    id: 'thread-lifecycle',
    patterns: [
      /^packages\/chat-runtime\//,
    ],
  },
  {
    id: 'pi-engine',
    patterns: [
      /^plugins\/pi-engine\//,
    ],
  },
  {
    id: 'im',
    patterns: [
      /^plugins\/(?:im|wecom|slack)\//,
      /^apps\/headless-server\/src\/im-/,
    ],
  },
  {
    id: 'agent-drivers',
    patterns: [
      /^plugins\/acp-engine\//,
      /^packages\/model-usage-policy\//,
    ],
  },
  {
    id: 'react-runtime',
    patterns: [
      /^packages\/react-runtime\//,
    ],
  },
  {
    id: 'terminal-lifecycle',
    patterns: [
      /^plugins\/terminal\//,
      /^apps\/headless-server\/src\/host-terminal-transport\.ts$/,
    ],
  },
  {
    id: 'web-push',
    patterns: [
      /^packages\/web-push-node\//,
    ],
  },
];

function globTokenToRegex(token) {
  const escaped = token.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`);
}

const repoRootUrl = new URL('../../', import.meta.url);

function expandIndirectTestTokens(token) {
  if (/^scripts\/dev\/test-[^/]+\.mjs$/.test(token)) {
    const source = readFileSync(new URL(token, repoRootUrl), 'utf8');
    return [...source.matchAll(/['"]((?:tests\/|packages\/[^/'"]+\/test\/)[^'"]+)['"]/g)].map(match => match[1]);
  }
  if (/^tests\/tsconfig[^/]*\.json$/.test(token)) {
    const config = JSON.parse(readFileSync(new URL(token, repoRootUrl), 'utf8'));
    const baseDir = posixPath.dirname(token);
    return (Array.isArray(config.files) ? config.files : [])
      .filter(entry => typeof entry === 'string')
      .map(entry => posixPath.normalize(posixPath.join(baseDir, entry)));
  }
  return [];
}

function collectScriptTestTokens(scripts, name, seen = new Set()) {
  if (seen.has(name) || typeof scripts[name] !== 'string') return [];
  seen.add(name);
  const tokens = [];
  const preHook = `pre${name}`;
  if (typeof scripts[preHook] === 'string') {
    tokens.push(...collectScriptTestTokens(scripts, preHook, seen));
  }
  const command = scripts[name];
  for (const step of parseScriptTestSteps(command)) {
    if (step.kind === 'suite-manifest' || step.kind === 'inline-test') {
      tokens.push(...step.entries);
      continue;
    }
    for (const [, subScript] of step.command.matchAll(/\bnpm run ([\w:.-]+)/g)) {
      tokens.push(...collectScriptTestTokens(scripts, subScript, seen));
    }
    for (const token of step.command.split(/\s+/)) {
      if (/^(?:tests\/|packages\/[^/]+\/test\/|scripts\/dev\/test-)/.test(token)) {
        tokens.push(token, ...expandIndirectTestTokens(token));
      }
    }
  }
  return tokens;
}

function loadQuickSuiteTestMatchers() {
  const manifest = JSON.parse(readFileSync(new URL('package.json', repoRootUrl), 'utf8'));
  const scripts = manifest.scripts ?? {};
  const matchers = new Map();
  for (const suite of quickTestSuites) {
    const tokens = [...new Set(collectScriptTestTokens(scripts, `test:${suite.id}`))];
    matchers.set(suite.id, tokens.map(globTokenToRegex));
  }
  return matchers;
}

const quickSuiteTestMatchers = loadQuickSuiteTestMatchers();
/**
 * Release and workflow tooling that builds no product. Every PR validates it
 * without the Web/server matrix: ci-plan.yml runs these tooling tests, and
 * workflow-lint checks every workflow change. build-matrix.yml and ci-plan.yml
 * themselves still run the matrix they define.
 */
export function releaseToolingOnly(path) {
  return /^\.github\/workflows\/(?!build-matrix\.yml$|ci-plan\.yml$)[^/]+\.ya?ml$/.test(path)
    || /^scripts\/release\/(?!publish-workbench-web\.mjs$)[^/]+\.(?:mjs|sh)$/.test(path)
    || /^tests\/tooling\/(?:android-release|ios-release|ios-testflight|app-release|container-release|product-version|dev-build)\.test\.mjs$/.test(path);
}
// Archive inputs need feedback on the PR itself. Product sources below are
// exercised by quick suites and still select the packaged rehearsal in the queue.
function isHeadlessArchiveInput(path) {
  return /^(deploy\/web-server\/|scripts\/server-deployment\/|apps\/headless-server\/src\/server-deployment\/|apps\/headless-server\/src\/headless-web-release\.mjs$)/.test(path)
    || /^(scripts\/(packaging\/(package-headless-linux\.mjs|install-headless-linux\.sh|headless-(codex-launcher|server-launcher)\.sh|headless-web-build\.mjs)|smoke\/server\/(smoke-headless-(package|release-upgrade)|headless-smoke-process|(?:build-)?legacy-codex-schedule|scheduled-codex-conversation|scheduled-script|automation-lifecycle)\.mjs)|config\/build-matrix\.json)$/.test(path)
    || /^scripts\/smoke\/server\/scheduled-(?:native-conversations|conversation-fixture)\.mjs$/.test(path)
    || path === "scripts/admin/automation-migrate.ts"
    || /^(packages\/(sqlite-node|storage-node)\/|\.github\/actions\/headless-upgrade\/)/.test(path)
    // The packaged lifecycle smoke exercises these surfaces through the browser.
    || /^apps\/workbench-web\/src\/(?:components\/(?:automation-management(?:-messages)?|conversation-task-menu|scheduled-tasks-page)\.tsx?|runtime\/(?:automation-management|conversation-schedules-extension|scheduled-task-catalog-context)\.ts|styles\/(?:automation-management|scheduled-tasks-page)\.scss)$/.test(path)
    || /^tests\/server\/(headless-installer|server-deployment)\.test\.mjs$/.test(path);
}

function isHeadlessRehearsalSource(path) {
  return /^(apps\/opencraft-cli\/src\/automation\.ts|packages\/access-control\/src\/automation(?:-import|-ledger|-runtime)?\.ts)$/.test(path)
    || path === "apps/workbench-web/src/components/toolbar-dock-model.ts";
}

/** Automatic checks stay on Linux/Web. Other platforms require an explicit manual request. */
export function planChanges(paths, { event = 'pull_request', unknownDiff = false, fullMatrix = false } = {}) {
  const websiteOnly = !unknownDiff && ['pull_request', 'merge_group'].includes(event)
    && paths.length > 0 && paths.every(isWebsitePath);
  const website = unknownDiff || event === 'workflow_dispatch'
    || paths.some(path => isWebsitePath(path) || path === websiteLogo);
  const builds = new Set();
  const audits = new Set();
  let managedWeb = false;
  let native = false;
  let headlessTests = false;
  let headlessPackage = false;
  let extensions = false;
  const web = () => builds.add('web-browser');
  const automaticChecks = () => { extensions = true; web(); auditDirectories.forEach(dir => audits.add(dir)); managedWeb = true; headlessTests = true; };
  if (unknownDiff || event === 'workflow_dispatch') automaticChecks();
  // An unreadable diff must still exercise the server archive, without starting macOS/Expo.
  if (unknownDiff) headlessPackage = true;
  if (event === 'workflow_dispatch' && fullMatrix) {
    portableTargets.forEach(target => builds.add(target));
    native = true;
    headlessPackage = true;
  }
  // Advisory databases change even when lockfiles do not.
  if (event === 'push' || event === 'schedule') auditDirectories.forEach(dir => audits.add(dir));
  for (const path of paths) {
    if (isWebsitePath(path)) continue;
    if (isExtensionDocPath(path)) {
      extensions = true;
      continue;
    }
    if (/^packages\/extension-(contract|runtime)\//.test(path)
      || /^tests\/extensions\/extension-.*\.test\.ts$/.test(path)
      || /^tests\/suites\/(?:pretest-)?extensions?(?:-storage)?\.txt$/.test(path)
      || path === 'apps/workbench-web/src/runtime/module-url-extension-loader.ts') extensions = true;
    if (isDocumentationPath(path)) continue;
    if (isHeadlessArchiveInput(path) || isHeadlessRehearsalSource(path)) {
      headlessTests = true;
      headlessPackage = true;
    }
    if (releaseToolingOnly(path)) continue;
    if (/^\.github\//.test(path) || /^(package(?:-lock)?\.json|\.npmrc|\.nvmrc|tsconfig[^/]*|config\/build-matrix\.json)$/.test(path)
      || path === 'scripts/ci/ci-plan.mjs' || path === 'tests/tooling/ci-plan.test.mjs') { automaticChecks(); continue; }
    if (path === '.gitleaks.toml') continue; // Secrets scan always runs.
    if (/^(runtime\/dsh|apps\/bridges\/hermes)\/(package(?:-lock)?\.json|\.npmrc)$/.test(path)) {
      audits.add(path.startsWith('runtime/') ? 'runtime/dsh' : 'apps/bridges/hermes');
    } else if (/^(apps|packages|plugins)\/[^/]+\/package\.json$/.test(path)) audits.add('.');
    if (/^apps\/workbench-web\//.test(path)) {
      web();
      if (!path.startsWith('apps/workbench-web/src/') || /\/web-updates[^/]*\./.test(path)) managedWeb = true;
      continue;
    }
    if (/^apps\/(?:android|ios)\//.test(path)) { web(); continue; }
    if (/^apps\/(desktop|opencraft-daemon|local-agent-host)\//.test(path) || path.startsWith('runtime/dsh/')) {
      headlessTests = true;
      continue;
    }
    // Web styles cannot be consumed by the Node host.
    if (/^(packages|plugins)\/.*\.(scss|css)$/.test(path)) {
      web(); continue;
    }
    if (/^(packages|plugins)\//.test(path)) { web(); managedWeb = true; headlessTests = true; continue; }
    if (/^(scripts\/(web-deployment|server-deployment)\/|apps\/headless-server\/src\/(web-deployment|server-deployment)\/|deploy\/web-server\/)/.test(path)
      || /^(scripts|tests)\/(.*web-(updates|deployment|release)|.*server-(updates|deployment)|.*public-release)/.test(path)
      || /^config\/playwright\.web-updates/.test(path)) { web(); managedWeb = true; headlessTests = true; continue; }
    // Unknown inputs retain Web and server coverage, not the opt-in platform matrix.
    web(); managedWeb = true; headlessTests = true;
  }
  return {
    targets: portableTargets.filter(target => builds.has(target)),
    audits: auditDirectories.filter(dir => audits.has(dir)),
    managedWeb, native, headlessTests, headlessPackage, extensions, website, websiteOnly,
  };
}

function isInternalMainPullRequest(eventName, event) {
  const repository = event?.repository;
  const pull = event?.pull_request;
  return eventName === 'pull_request'
    && repository?.full_name === 'opencraft-app/opencraft'
    && Number.isSafeInteger(repository.id)
    && repository.id > 0
    && pull?.base?.ref === 'main'
    && pull.base.repo?.id === repository.id
    && pull.head?.repo?.id === repository.id
    && ['OWNER', 'MEMBER'].includes(pull.author_association);
}

function affectsValidation(path) {
  return /^(?:\.github|config|deploy|scripts\/(?:ci|check|packaging|release)|tests\/(?:suites|support|tooling))\//.test(path)
    || /(?:^|\/)(?:package(?:-lock)?\.json|tsconfig[^/]*\.json|\.npmrc|\.nvmrc|\.gitleaks\.toml)$/.test(path);
}

export function selectQuickTests(paths) {
  const selected = new Set();
  const unmappedPaths = [];
  for (const path of paths) {
    if (isWebsitePath(path) || releaseToolingOnly(path) || path === '.gitleaks.toml') continue;
    let matched = false;
    if (isExtensionDocPath(path)) {
      selected.add('extensions');
      matched = true;
    } else if (isDocumentationPath(path)) {
      continue;
    }
    for (const suite of quickTestSuites) {
      if (suite.patterns.some(pattern => pattern.test(path))
        || quickSuiteTestMatchers.get(suite.id)?.some(pattern => pattern.test(path))) {
        selected.add(suite.id);
        matched = true;
      }
    }
    if (!matched) unmappedPaths.push(path);
  }
  // Keep smoke fallback per unmapped product file so a mapped sibling cannot suppress it.
  if (unmappedPaths.length > 0) {
    const fallbackPlan = planChanges(unmappedPaths, { event: 'pull_request' });
    if (fallbackPlan.targets.includes('web-browser')) selected.add('chat');
    if (fallbackPlan.headlessTests) selected.add('appserver-client');
    if (fallbackPlan.managedWeb || unmappedPaths.some(path => /^apps\/(?:desktop|android|ios)\//.test(path))) {
      selected.add('startup');
    }
    if (fallbackPlan.extensions) selected.add('extensions');
  }
  return quickTestSuites.map(suite => suite.id).filter(id => selected.has(id));
}

export function planRun(paths, { eventName, event, unknownDiff = false, fullMatrix = false }) {
  const plan = planChanges(paths, { event: eventName, unknownDiff, fullMatrix });
  const fastPr = !unknownDiff && isInternalMainPullRequest(eventName, event)
    && !plan.website && !plan.audits.length && !paths.some(affectsValidation)
    && !paths.some(path => !isDocumentationPath(path) && isHeadlessArchiveInput(path));
  if (!fastPr) return { ...plan, fastPr, quickTests: [] };

  const quickTests = selectQuickTests(paths);
  return {
    ...plan,
    targets: [],
    managedWeb: false,
    headlessTests: false,
    headlessPackage: false,
    extensions: false,
    fastPr,
    quickTests,
  };
}

export function changedPaths(eventName, event, cwd = process.cwd()) {
  if (eventName === 'workflow_dispatch' || eventName === 'schedule') return [];
  const [base, head] = eventName === 'pull_request' ? [event.pull_request?.base?.sha, event.pull_request?.head?.sha]
    : eventName === 'merge_group' ? [event.merge_group?.base_sha, event.merge_group?.head_sha]
    : [event.before, event.after];
  if (![base, head].every(sha => typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha) && !/^0+$/.test(sha))) {
    throw new Error('No usable diff endpoints');
  }
  // PRs compare against their merge base; pushes and merge queue groups cover
  // everything on top of their base (a group holds every PR queued ahead of it).
  // No rename detection: both old and new paths must participate in selection.
  const range = `${base}${eventName === 'pull_request' ? '...' : '..'}${head}`;
  return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', range, '--'], {
    cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  }).split('\0').filter(Boolean);
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME;
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  let paths = [], unknownDiff = false;
  try { paths = changedPaths(eventName, event); }
  catch { unknownDiff = true; console.warn('Diff unavailable; selecting Web and server validation.'); }
  const fullMatrix = process.env.CI_FULL_MATRIX === 'true';
  const plan = planRun(paths, { eventName, event, unknownDiff, fullMatrix });
  const outputs = {
    'fast-pr': plan.fastPr, 'quick-tests': JSON.stringify(plan.quickTests),
    targets: JSON.stringify(plan.targets), audits: JSON.stringify(plan.audits),
    website: plan.website, 'website-only': plan.websiteOnly,
    'has-builds': plan.targets.length > 0, 'has-audits': plan.audits.length > 0,
    'managed-web': plan.managedWeb, native: plan.native,
    'headless-tests': plan.headlessTests, 'headless-package': plan.headlessPackage, extensions: plan.extensions,
  };
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
    Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(''));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `## Selected CI work\n\n- Internal PR fast checks: ${plan.fastPr}\n- Quick test suites: ${plan.quickTests.join(', ') || 'none'}\n- Portable builds: ${plan.targets.join(', ') || 'none'}\n- Website: ${plan.website}\n- Dependency audits: ${plan.audits.join(', ') || 'none'}\n- Managed Web: ${plan.managedWeb}\n- Extension contracts: ${plan.extensions}\n- Server tests: ${plan.headlessTests}\n- Server archive: ${plan.headlessPackage}\n- macOS native compile: ${plan.native}\n- Full matrix requested: ${eventName === 'workflow_dispatch' && fullMatrix}\n- Diff unavailable: ${unknownDiff}\n`);
  console.log(JSON.stringify(plan, null, 2));
}
if (process.argv[1] && existsSyncEntry(process.argv[1]) && realpathSyncEntry(process.argv[1]) === realpathSyncEntry(new URL(import.meta.url))) main();
