# DOT RIG v2

픽셀 펫·캐릭터 도안을 부위로 나누고 뼈대로 이어서, 동작 애니메이션을 스프라이트 시트로 굽는 도구.
2048 펫 뽑기·키우기(진화)에 쓸 펫 모션을 만드는 용도.

## 구조

```
index.html          편집기 (브라우저에서 바로 열기)
engine/dotrig.js    엔진 — DOM 없음, 브라우저·Node 겸용 (나중에 MCP 서버가 그대로 씀)
engine/samples.js   샘플 도안 (고양이·사람·슬라임)
```

## 엔진 핵심

- **자유 뼈대**: 부위 수 제한 없음. 부위마다 역할·부모·관절·그리는 순서.
  자식은 부모의 이동·회전을 따라가고, 늘이기·누르기는 안 물려받음(얼굴이 안 찌그러짐).
- **역할 기반 동작**: `body, head, ear, tail, arm, forearm, leg, shin, wing, extra`.
  동작은 역할에만 반응하므로 진화해서 몸 구조가 바뀌어도 같은 동작을 그대로 씀.
- **동작**: 대기 · 걷기 · 신남(점프) · 잠 · 먹기 · 쓰다듬기 반응.
- **회전**: Scale2x ×3(8배) 후 샘플링하는 RotSprite 방식. 작은 팔다리(8px 미만)는 회전 대신 1px 이동.
- **가져오기**: 정수배 도트 자동 축소, AI가 그린 도트풍 이미지는 블록별 최빈색으로 축소, 테두리 배경 제거.

## 사용 (Node)

```js
const R = require('./engine/dotrig.js');
const rig = R.createRig(w, h, rgbaPixels);
R.autoSplit(rig, 'quadruped', { facing: 1 });
const sheet = R.sheet(R.bakeAll(rig, { amp: 1 }), 4); // { width, height, data, meta }
```

`meta.actions.<동작>.row` 줄에 `frames`개 프레임이 `frameMs` 간격으로 있음. `meta.anchor`는 발 위치.

## 다음 단계

- MCP 서버로 감싸기 (`rig_from_image`, `edit_parts`, `bake_sheet` 같은 도구)
- 표정 바꾸기(눈 감기·입 벌리기) 같은 그림 교체 부위
- 동작 추가 (공격·피격·진화 연출)
