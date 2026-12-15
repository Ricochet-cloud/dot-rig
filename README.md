# DOT RIG v2

픽셀 펫·캐릭터 도안을 부위로 나누고 뼈대로 이어서, 동작 애니메이션을 스프라이트 시트로 굽는 도구.
2048 펫 뽑기·키우기(진화)에 쓸 펫 모션을 만드는 용도.

## 구조

```
index.html          편집기 (브라우저에서 바로 열기)
engine/dotrig.js    엔진 — DOM 없음, 브라우저·Node 겸용 (나중에 MCP 서버가 그대로 씀)
engine/samples.js   샘플 도안 (고양이·사람·슬라임)
mcp/server.js       MCP 서버 (Claude가 그림 보고 부위 나누기 → 굽기)
pets/               MCP로 만든 펫 (펫마다 폴더: 리그·시트·JSON·GIF·원본)
examples/pet1/      예제 펫
```

## 엔진 핵심

- **자유 뼈대**: 부위 수 제한 없음. 부위마다 역할·부모·관절·그리는 순서.
  자식은 부모의 이동·회전을 따라가고, 늘이기·누르기는 안 물려받음(얼굴이 안 찌그러짐).
- **역할 기반 동작**: `body, head, ear, tail, arm, forearm, leg, shin, wing, extra`.
  동작은 역할에만 반응하므로 진화해서 몸 구조가 바뀌어도 같은 동작을 그대로 씀.
- **동작**: 대기 · 걷기 · 신남(점프) · 잠 · 먹기 · 쓰다듬기 반응.
- **회전**: Scale2x ×3(8배) 후 샘플링하는 RotSprite 방식. 작은 팔다리(8px 미만)는 회전 대신 1px 이동.
- **가져오기**: 정수배 도트 자동 축소, AI가 그린 도트풍 이미지는 실제 도트 칸을 찾아 다시 찍기, 비슷한 색 합치기, 테두리 배경 제거, 여백 자르기.
- **숨쉬기**: 대기·잠은 부위를 움직이지 않고 발 기준으로 몸 전체를 살짝 늘였다 줄임 (틈 없음, 부위 안 나눈 펫도 됨).
- **움직임 종류** (`style`, 동작별로 섞기 가능: `{ default: 'float', sleep: 'still' }`)
  - `whole`(기본): 숨쉬기 늘이기·누르기, 걷기 기우뚱, 신남 쪼그림→늘어남
  - `float`: 위아래로 둥실 (나비·유령·구름 위 몬스터), 걸을 땐 앞으로 기울어 떠감
  - `hop`: 통통 튀며 걷기·신남 (사람형·작은 몬스터)
  - `still`: 몸은 그대로, 잠은 Zzz만 (로봇·탈것·할배)
  - `parts`: 팔·날개를 크게 휘두름
- **바닥 소품 고정** (`fixedBottom: N`): 그림 맨 아래 N줄(웅덩이·파도·금화·구름 받침)은 움직이지 않고 몸 위에 덮어 그림.
- **잠 Zzz**: 잠 동작에 머리 위로 z z Z가 떠오름 (`zzz: false`로 끔).
- **좌우 뒤집기**: 가져올 때 `flip`(왼쪽 보는 그림 → 오른쪽), 구울 때 `flip`(결과만). 옆모습인데 반대쪽을 보는 것 같으면 가져오기에서 경고. `sheet.json`에 `facing` 기록.
- **큰 그림 바로 넣기**: 도트 격자가 없는 그림은 배경 지우고 → 여백 자르고 → 목표 키로 한 번에 면적 평균 축소 → 32색(`maxColors`). 여러 마리면 `pick: 2`로 하나만, 또는 `import_sheet`.
- **WebP 저장** (기본): 무손실이라 색이 그대로, PNG 대비 1/10~1/20 크기. `format: 'png' | 'both'`.
- **굽기 설정 기억**: 한 번 구운 설정(칸·동작·움직임·고정 줄·형식)이 리그 파일에 저장돼서 다음 굽기·폴더째 굽기에 그대로 쓰임.
- **관절 자동 위치**: 머리·귀·꼬리·날개·아래 마디는 부모와 맞닿은 곳의 가운데(목, 꼬리 뿌리, 팔꿈치)에 잡힘.
- **빈자리 메우기**: 부위가 움직여서 생긴 구멍(둘러싸인 빈칸)을 주변 색으로 채움.
- **눈 감기**: `eye` 역할 부위는 대기에서 깜빡, 잠·쓰다듬기에서 감김 (주변 피부색으로 덮고 가로줄). 그림을 따로 안 그려도 됨.
- **칸 크기 고정**: `cell: [80, 80]` → 모든 프레임이 같은 칸, 발이 칸 바닥 가운데. 진화 단계끼리 같은 칸.
- **한 장에 여러 마리**: 빈 세로줄로 나누고, 마리마다 도트 격자를 따로 찾되 가장 작은 도트 크기를 공통 기준으로 맞춰 진화 크기 비율 유지.
- **키 맞추기**: 가져올 때 `height`로 펫 그림 키(px)를 단계별로 지정 (예: 1단 28 · 2단 40 · 3단 56).

## 사용 (Node)

```js
const R = require('./engine/dotrig.js');
const rig = R.createRig(w, h, rgbaPixels);
R.autoSplit(rig, 'quadruped', { facing: 1 });
const sheet = R.sheet(R.bakeAll(rig, { amp: 1 }), 4); // { width, height, data, meta }
```

`meta.actions.<동작>.row` 줄에 `frames`개 프레임이 `frameMs` 간격으로 있음. `meta.anchor`는 발 위치.

## MCP 서버

설치 (한 번):

```powershell
cd C:\My_Project_Pri\TOOLS\dot-rig\mcp
npm install
```

Claude 데스크톱 앱 → 설정 → 개발자 → 설정 편집(`%APPDATA%\Claude\claude_desktop_config.json`)에 추가 후 앱 완전히 껐다 켜기:

```json
{
  "mcpServers": {
    "dot-rig": {
      "command": "node",
      "args": ["C:\\My_Project_Pri\\TOOLS\\dot-rig\\mcp\\server.js"]
    }
  }
}
```

저장 위치를 바꾸려면 `"env": { "DOTRIG_HOME": "다른 폴더" }`.

| 도구 | 하는 일 |
|---|---|
| `dotrig_import` | 그림 → 리그 (도트 칸 찾기·배경 제거·자동 나누기), 좌표 격자 그림 반환 |
| `dotrig_import_sheet` | 진화 단계처럼 여러 마리가 나란히 있는 그림 한 장 → `이름_1`, `이름_2`, `이름_3` (크기 비율 유지) |
| `dotrig_view` | 원본 + 부위 색 그림, 부위 목록, 주요 색 |
| `dotrig_assign` | 사각형·색·씨앗·기존 부위 조건으로 픽셀을 부위에 넣기, 새 부위 만들기, `part: '-'`로 지우기(갇힌 배경) |
| `dotrig_part` | 부위 이름·역할·부모·z·관절 바꾸기, 합치기, 지우기 |
| `dotrig_preview` | 동작 프레임 그림으로 확인 |
| `dotrig_bake` | `<이름>-sheet.webp`(또는 png) / `-sheet.json` / `-preview.gif` 저장, 설정 기억 |
| `dotrig_bake_all` | 저장 폴더의 펫 전부(또는 고른 펫·접두어) 한 번에 굽기 |
| `dotrig_list` | 펫 목록, 템플릿·역할·동작 |

채팅 예: "Downloads에 있는 펫.png를 '불꽃여우_1'로 키 28px로 가져와서 네발로 나누고, 눈 떼고, 80×80 칸에 대기·걷기·신남·잠만 구워줘"

### 확장 파일로 설치 (Store판 Claude 앱 등 설정 파일 위치가 헷갈릴 때)

`dist/dot-rig.mcpb` 더블클릭 → 설치. 엔진을 고치면 다시 묶어야 함.

## 명령줄 (cli.js)

```powershell
cd C:\My_Project_Pri\TOOLS\dot-rig\mcp
node cli.js bake-all                         # pets 폴더 전부 (펫마다 기억한 설정)
node cli.js bake-all D:\다른\폴더 --format webp
node cli.js bake-all --prefix fox_ --cell 96x96
node cli.js bake bee_2 --style float --actions idle,walk,happy,sleep
node cli.js bake robot_2 --style-sleep still
node cli.js bake droplet_3 --style float --fixed-bottom 18
node cli.js import ..\src\fox-3.png fox_3 --template quadruped --height 81 --flip
node cli.js import-sheet 진화3단.png 여우 --count 3
node cli.js list
```

## 다음 단계

- 입 벌리기 등 다른 표정, 직접 그린 표정 그림으로 바꾸기
- 동작 추가 (공격·피격·진화 연출)
- 2048 펫 플레이어 (시트 + JSON 재생)
