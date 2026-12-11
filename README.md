# dpresume

Personal resume/portfolio site built with **Next.js (App Router) + React**, JavaScript, statically
exported and hosted on GitHub Pages.

```bash
pnpm install
pnpm dev      # local dev server
pnpm lint     # zero-warning ESLint gate
pnpm build    # static export to ./dist
pnpm start    # serve ./dist locally
./build.sh    # clean-build ./dist and mirror it into ../devendraprasad1984.github.io
```

App code lives in `src/` (routes in `src/app/`) and static assets in `public/`. Other root
folders are unrelated standalone projects.











claude
curl -fsSL https://claude.ai/install.sh | bash
pnpm install -g @anthropic-ai/claude-code


brew services start postgresql@19


brew install --cask nextpad++


===agents:ai:==
index: https://artificialanalysis.ai/
token counter: https://aiven.io/tools/token-counter, generally token is 3/4 of a word, so 100 words=75 tokens

bash ~/workspace/obsidian_memory/setup-agent-memory.sh
~/AGENTS.md, ~/CLAUDE.md

A harness is the software that wraps around an AI model and turns it into something that can actually do work.
An AI model on its own (Claude, GPT, Gemini) only does one thing: it takes text in and gives text out. It can't open files, run commands, or remember what happened yesterday
Agent = Model + Harness (pi.dev, opencode)
The model makes the decisions, and the harness carries them out.


LM Studio|OLAMA|oMLX, alibaba - qwen 3.8-27B-MLX-4bit, google-gemma, openAI-gpt-oss, deepseek-DeepSeek, Zhipu-GLM
models tiny:under 10b, apples built in, phi-4 mini, gemma 4 E4B, qwen 3.5 9B
small: 10B to 40B: gemma 4 12B, gpt oss 20B, qwen3.8 27B, muse glimmer, gemma 4 31B, qwen 3.6 35B
mediumL 40B to 350B: gpt-oss-120b, qwen 3.8 flash next, MiMO-v2.6-Flash, GLM-5.3 Flash
large: 350B to 1T: MiniMax M3, DeepSeek flash V4.1, GLM 5.3
huge: MiMo-V2.6-Pro, DeepSeek V4 Pro, Qwen 3.8 2.4T, Kimi K3

llama: meta facebook
gemma: google
qwen, deepseek, kimi: china


ollama for mac: brew install ollama, curl -fsSL https://ollama.com/install.sh | sh, https://ollama.com, https://docs.ollama.com/llms.txt, https://docs.ollama.com/quickstart.md
If I want to call Ollama from code, read https://docs.ollama.com/api/introduction.md. If this project already uses the OpenAI or Anthropic SDK, also read https://docs.ollama.com/api/openai-compatibility.md or https://docs.ollama.com/api/anthropic-compatibility.md.
- For any other question, search the full docs at https://docs.ollama.com/llms-full.txt.

LMStudio: https://lmstudio.ai/: no terminal, download, load in one chat window, document chat built in

Ollama(meta):https://ollama.com/: runs quietly in background, other apps plug into it, like claude code, mostly used from terminal
sudo systemctl start ollama        # start
sudo systemctl enable ollama       # start automatically at boot
sudo systemctl status ollama       # check it's running
sudo systemctl restart ollama      # restart after config changes
journalctl -u ollama -f            # follow the logs
ollama serve
curl http://localhost:11434        # should reply "Ollama is running"
ollama list


oMLX: https://omlx.ai/: built only for apple chips, most speed settings, for people chasing every bit of speed
from source:
git clone https://github.com/jundot/omlx
cd omlx && pip install -e .
omlx start | stop | restart, brew services start|stop|restart|info omlx
omlx serve --model-dir ~/workspace/ai_models
~/.omlx/bin/omlx
base path: /Users/devendra/.omlx
my omlx api key: Rbs1984#, model directory: /Users/devendra/workspace/ai_models, local port: 6000
server alias: localhost, 127.0.0.1, Devendras-Mac-Studio.local, 192.168.1.3
http://127.0.0.1:6202/admin/dashboard--->Rbs1984#, api key: 9582797772
https://huggingface.co/Jundot/Qwen3.8-27B-oQ4e-mtp
local: Qwen3.8-27B, Jundot/Qwen3.8-27B-oQ4e-mtp
https://modelscope.cn/models/mlx-community/Qwen4-35B-A3B-4bit

harness: https://opencode.ai/, curl -fsSL https://opencode.ai/v2/install | bash
pi.dev: curl -fsSL https://pi.dev/install.sh | sh, base path: /Users/devendra/.pi, npm uninstall -g @earendil-works/pi-coding-agent
main coding repo: https://github.com/earendil-works/pi/tree/main/packages/coding-agent
models: https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md
with claude: '/Applications/oMLX.app/Contents/MacOS/omlx-cli' launch claude
with claude-desktop: '/Applications/oMLX.app/Contents/MacOS/omlx-cli' launch claude_desktop
ANTHROPIC_BASE_URL='http://127.0.0.1:6202' ANTHROPIC_AUTH_TOKEN='Rbs1984#' ANTHROPIC_DEFAULT_OPUS_MODEL='Qwen3.8-27B-oQ4e-mtp' ANTHROPIC_DEFAULT_SONNET_MODEL='Qwen3.8-27B-oQ4e-mtp' ANTHROPIC_DEFAULT_HAIKU_MODEL='Qwen3.8-27B-oQ4e-mtp' API_TIMEOUT_MS=3000000 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 claude --disallowedTools LSP
with pi:'/Applications/oMLX.app/Contents/MacOS/omlx-cli' launch pi

models: https://pi.dev/models/amazon-bedrock/global-anthropic-claude-fable-5?provider=amazon-bedrock

everything claude code worldflowai, affan mustafa: https://github.com/worldflowai/everything-claude-code, https://github.com/affaan-m/ecc

create code knowledge graphs to save tokens graphyfi: https://github.com/Graphify-Labs/graphify
install uv: curl -LsSf https://astral.sh/uv/install.sh | sh
uv tool install graphifyy
graphify install
graphify cursor install              # Cursor
graphify install --platform codex    # Codex (invoke with $graphify, not /graphify)




agent apps that runs on your own model:
hermes: ollama launch hermes
openclaw: ollama launch openclaw
LMStudio Bionic
Goose: opensource free desktop app for everyday jobs with more than 70 plugins
coding: claude Code, ollama launch claude
codex: ollama launch codex

=================
