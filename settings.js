const DEFAULT_QUERIES = [
  '("Chief Marketing Officer" OR CMO)',
  '("Chief Marketing & Communications Officer" OR "Chief Marketing and Communications Officer")',
  '("VP of Marketing" OR "Vice President of Marketing")',
  '("Head of Marketing" OR "Head of Marketing & Communications" OR "Head of Marketing and Communications" OR "Head of Marketing Communications")',
  '("Marketing Director" OR "Director of Marketing" OR "Digital Marketing Director")',
  '("Marketing Manager" OR "Digital Marketing Manager" OR "Content Marketing Manager")',
  '(Founder OR "Co-Founder" OR Owner)',
  '(CEO OR "Chief Executive Officer" OR President)'
];

const aiChatUrlInput = document.getElementById('aiChatUrl');
const aiSkillNameInput = document.getElementById('aiSkillName');
const skillPreview = document.getElementById('skillPreview');
const queriesInput = document.getElementById('queries');
const blacklistInput = document.getElementById('blacklist');
const saveStatus = document.getElementById('saveStatus');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');

function normalizeSkill(raw) {
  return String(raw || '').trim();
}

function renderSkillPreview() {
  const skill = normalizeSkill(aiSkillNameInput.value);
  skillPreview.textContent = '';
  if (skill) {
    const code = document.createElement('code');
    code.textContent = skill;
    skillPreview.append('Analyze Data will type ', code, ', paste the collected rows, and press Enter.');
  } else {
    skillPreview.textContent = 'No skill name set — Analyze Data will paste the collected rows and press Enter.';
  }
}

function linesFrom(textarea) {
  return textarea.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
}

function showStatus(text, tone = 'neutral') {
  saveStatus.textContent = text;
  saveStatus.dataset.tone = tone;
}

async function saveAllSettings() {
  const rawUrl = aiChatUrlInput.value.trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        showStatus('AI Chat URL must start with http:// or https://.', 'danger');
        return;
      }
    } catch {
      showStatus('Enter a valid AI Chat URL starting with http:// or https://.', 'danger');
      return;
    }
  }

  const queries = linesFrom(queriesInput);
  const blacklist = linesFrom(blacklistInput);
  const aiSkillName = normalizeSkill(aiSkillNameInput.value);
  aiSkillNameInput.value = aiSkillName;
  renderSkillPreview();

  await chrome.storage.local.set({
    aiChatUrl: rawUrl,
    aiSkillName,
    queries: queries.length ? queries : [...DEFAULT_QUERIES],
    blacklist
  });
  showStatus('Settings saved.', 'success');
}

aiSkillNameInput.addEventListener('input', renderSkillPreview);
saveSettingsBtn.addEventListener('click', saveAllSettings);

document.addEventListener('DOMContentLoaded', async () => {
  const stored = await chrome.storage.local.get({
    aiChatUrl: '',
    aiSkillName: '',
    queries: DEFAULT_QUERIES,
    blacklist: []
  });

  aiChatUrlInput.value = stored.aiChatUrl || '';
  aiSkillNameInput.value = normalizeSkill(stored.aiSkillName);
  queriesInput.value = (stored.queries?.length ? stored.queries : DEFAULT_QUERIES).join('\n');
  blacklistInput.value = (stored.blacklist || []).join('\n');

  if (!aiChatUrlInput.value) {
    const config = await chrome.runtime.sendMessage({ type: 'GET_AI_CONFIG' }).catch(() => null);
    if (config?.ok && config.url) aiChatUrlInput.placeholder = config.url;
  }
  renderSkillPreview();
});
 

