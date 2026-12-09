# 책다리: 중고 교재 거래 서비스

웹서비스설계 Term Project 보고서 · 개인 프로젝트

| 항목 | 내용 |
| --- | --- |
| 학번 / 이름 | 202412941 / 박주연 |
| GitHub | https://github.com/qkrzoo8/textbook-market |
| 제출 커밋 SHA | (제출 직전 커밋으로 기입) |
| JCloud 주소 | (배포 후 기입) |
| 시연 영상 | (업로드 후 기입) |
| 기술 | Vue 3 · Vite / Node.js 24 · Express 5 / SQLite(node:sqlite) / JWT · scrypt |

## 01. 서비스 소개와 범위

### 해결할 문제

학기가 끝나면 다 쓴 전공·교양 교재가 그대로 남고, 새 학기에는 같은 책을 새로 사야 합니다. 학교 커뮤니티 게시판에 "팝니다" 글을 올리는 방식은 ① 어느 단과대학·과목 책인지 찾기 어렵고 ② 여러 사람이 동시에 "살게요"라고 해서 누가 사는지 정리되지 않으며 ③ 거래가 끝났는지 글만 보고는 알 수 없습니다.

**책다리**는 "학생이 다 쓴 교재를 판매 등록하면, 다른 학생이 구매를 요청하고, 판매자가 한 명을 골라 예약한 뒤 직거래 후 거래 완료를 기록하는 서비스"입니다.

### 사용자

| 사용자 | 하는 일 |
| --- | --- |
| 방문자 | 단과대학 → 교양/전공/일반선택 순으로 교재를 찾아봄 (로그인 없이) |
| 회원(판매자) | 교재 등록·수정, 받은 요청 수락·거절, 예약 해제, 거래 완료 |
| 회원(구매자) | 구매 요청·취소, 찜, 거래 완료 후 후기 |
| 관리자 | 신고 처리(글 숨김), 회원 정지, 운영 현황 확인 |

판매자와 구매자는 별도 역할이 아니라 **데이터 소유권**(교재의 `seller_id`, 요청의 `buyer_id`)으로 구분합니다.

### 핵심 흐름

판매 등록 → 구매 요청 → 판매자 수락(예약) → 거래 완료

### 구현한 기능

| 구분 | 기능 |
| --- | --- |
| 핵심 흐름 | 판매 등록·수정·삭제·판매 중지, 구매 요청·취소, 수락·거절, 예약 해제, 거래 완료, 진행 기록(이력) |
| 분류·조회 | 전북대 단과대학 16개 + 공통, 교양/전공/일반선택, 학과·과목(대표 과목 358개), 검색, 가격 범위, 정렬, 페이지 |
| 신뢰 | 거래 완료 후 후기·판매자 평점, 신고 → 관리자 처리 |
| 편의 | 알림(요청·수락·거절·완료·가격 인하 등), 찜, 내 정보(이름·비밀번호 변경) |
| 관리 | 관리자 현황 통계, 신고함, 판매글 숨김, 회원 정지 |
| 보안·일관성 | scrypt 비밀번호 해시, JWT, 서버 권한 검사, 트랜잭션, 중복 요청 방지, 로그인 시도 제한 |
| 검증·운영 | API 자동화 테스트 87개, 실제 브라우저 흐름 테스트, GitHub Actions, JCloud 배포 스크립트 |

### 구현하지 않은 기능

- 채팅·결제·사진 업로드: 학내 직거래를 전제로 하고, 요청 메시지(300자)로 약속을 잡습니다.
- 구매자의 거래 완료 확인 단계: 완료는 판매자가 기록하고, 대신 구매자 후기로 신뢰를 보완합니다.
- 실시간 알림 푸시: 30초마다 안 읽은 알림 수를 확인합니다.
- 전북대 전체 교과목 목록: 학과 홈페이지마다 형식이 달라 대표 과목만 넣고, CSV로 확장할 수 있게 했습니다.

## 02. 설계

자세한 표와 전체 API 목록은 저장소의 `docs/design.md`에 있습니다. 여기서는 핵심만 정리합니다.

### 2-1. 핵심 상태전이도

**판매글 (listings.status)**

```mermaid
stateDiagram-v2
    [*] --> ON_SALE: 판매 등록
    ON_SALE --> RESERVED: 요청 수락 (판매자)
    RESERVED --> ON_SALE: 예약 해제 (판매자) / 예약 취소 (구매자)
    RESERVED --> SOLD: 거래 완료 (판매자)
    ON_SALE --> WITHDRAWN: 판매 중지 (판매자)
    SOLD --> [*]
    WITHDRAWN --> [*]
```

**구매 요청 (purchase_requests.status)**

```mermaid
stateDiagram-v2
    [*] --> PENDING: 구매 요청
    PENDING --> ACCEPTED: 수락 (판매자)
    PENDING --> REJECTED: 거절 / 다른 요청 수락 / 판매 중지
    PENDING --> CANCELED: 취소 (구매자 본인)
    ACCEPTED --> COMPLETED: 거래 완료
    ACCEPTED --> CANCELED: 예약 취소 (구매자 본인)
    ACCEPTED --> REJECTED: 예약 해제 (판매자)
```

`SOLD`, `WITHDRAWN`, `REJECTED`, `CANCELED`, `COMPLETED`는 종료 상태이며 어떤 API로도 바꿀 수 없습니다. 두 번째 흐름으로 **신고**(`OPEN` → `RESOLVED`(글 숨김) / `DISMISSED`)가 있습니다.

### 2-2. 상태 변경의 주체와 조건

서버는 모든 변경에서 **인증 → 존재·공개 여부 → 권한 → 상태·조건 → 저장** 순서로 검사합니다(`backend-express/src/market.js`).

| 행동 | 실행 주체 | 허용 조건 | 한 트랜잭션에서 함께 바뀌는 것 | 거절 |
| --- | --- | --- | --- | --- |
| 구매 요청 | 판매자가 아닌 회원 | 교재 `ON_SALE`, 숨김 아님, 내 진행 중 요청 없음 | 요청, 이력, 판매자 알림 | 403 / 409 |
| 수락 | 판매자 | 요청 `PENDING`, 교재 `ON_SALE` | 요청 `ACCEPTED`, 교재 `RESERVED`, **다른 대기 요청 `REJECTED`**, 이력, 알림 | 403 / 409 |
| 거절 | 판매자 | 요청 `PENDING` | 요청, 이력, 알림 | 403 / 409 |
| 취소 | 요청한 구매자 | 요청 `PENDING` 또는 `ACCEPTED` | 요청 `CANCELED`, (예약이었다면) 교재 `ON_SALE` | 403 / 409 |
| 예약 해제 | 판매자 | 교재 `RESERVED` | 수락 요청 `REJECTED`, 교재 `ON_SALE` | 403 / 409 |
| 거래 완료 | 판매자 | 교재 `RESERVED` | 요청 `COMPLETED`, 교재 `SOLD`, 알림 | 403 / 409 |
| 수정 | 판매자 | 교재 `ON_SALE` (예약 후 조건 변경 방지) | 교재, 이력, (가격 인하 시) 찜한 사람 알림 | 403 / 409 |
| 삭제 | 판매자 | `ON_SALE` + 요청 기록 0건 | 교재·이력 삭제 | 409 `HAS_REQUESTS` → 판매 중지 안내 |
| 판매 중지 | 판매자 | 교재 `ON_SALE` | 교재 `WITHDRAWN`, 대기 요청 전부 `REJECTED` | 403 / 409 |
| 후기 | 거래한 구매자 | 요청 `COMPLETED`, 후기 없음 | 후기 | 403 / 409 |
| 신고 처리 | 관리자 | 신고 `OPEN` | 같은 글 신고 전부 `RESOLVED`, 글 숨김, 판매자 알림 | 403 / 409 |
| 회원 정지 | 관리자 | 대상이 관리자·본인 아님 | 정지, 대상의 대기 요청 취소, 판매중 글 숨김 | 403 / 409 |

**삭제 대신 비활성화**: 구매 요청이 한 번이라도 있었던 교재를 지우면 구매자의 요청 기록이 사라지므로, 이 경우 삭제를 거절하고 판매 중지(`WITHDRAWN`)를 안내합니다.

### 2-3. ERD

```mermaid
erDiagram
    users ||--o{ listings : "판매"
    users ||--o{ purchase_requests : "요청"
    colleges ||--o{ listings : "분류"
    colleges ||--o{ courses : "개설"
    listings ||--o{ purchase_requests : "받음"
    listings ||--o{ listing_events : "이력"
    purchase_requests ||--o| reviews : "후기"
    listings ||--o{ reports : "신고됨"
    users ||--o{ notifications : "받음"
    users ||--o{ favorites : "찜"
    listings ||--o{ favorites : "찜됨"
```

| 테이블 | 핵심 컬럼과 제약 |
| --- | --- |
| users | email UNIQUE, password_salt/hash(scrypt), role USER·ADMIN, suspended |
| listings | seller_id, college_id, category GENERAL·MAJOR·ELECTIVE, price 0~1,000,000 CHECK, status CHECK, hidden |
| purchase_requests | status CHECK, **부분 UNIQUE (listing_id, buyer_id) WHERE status IN (PENDING, ACCEPTED)**, **부분 UNIQUE (listing_id) WHERE status = ACCEPTED** |
| reviews | request_id UNIQUE, rating 1~5 CHECK |
| reports | 부분 UNIQUE (listing_id, reporter_id) WHERE status = OPEN |
| listing_events | 누가·언제·무엇을 바꿨는지 (상세 화면 "진행 기록") |
| idempotency_keys | (user_id, key) PK — 같은 등록 요청 재전송 방지 |
| colleges / courses | 단과대학, 과목(단과대학·구분·학과·과목명 UNIQUE) |
| notifications, favorites, login_failures | 알림, 찜((user_id, listing_id) PK), 로그인 실패 기록 |

### 2-4. 주요 API

| 메서드 | 경로 | 역할 |
| --- | --- | --- |
| POST | `/api/auth/signup`, `/api/auth/login` | 회원가입(201)·로그인, JWT 발급 |
| GET | `/api/colleges`, `/api/courses` | 단과대학별 판매중 수, 과목 검색 |
| GET | `/api/listings?college=&category=&course=&q=&sort=&page=` | 목록 (전체 개수는 `X-Total-Count` 헤더) |
| POST·PUT·DELETE | `/api/listings`, `/api/listings/:id` | 등록(`Idempotency-Key` 지원)·수정·삭제 |
| POST | `/api/listings/:id/requests` | 구매 요청 |
| POST | `/api/requests/:id/accept` · `reject` · `cancel` | 수락·거절·취소 |
| POST | `/api/listings/:id/release` · `complete` · `withdraw` | 예약 해제·거래 완료·판매 중지 |
| POST | `/api/requests/:id/review`, `/api/listings/:id/reports` | 후기, 신고 |
| GET·PATCH·POST | `/api/admin/...` | 통계, 신고 처리, 숨김, 회원 정지 (관리자만) |

오류는 모두 `{ "code", "message" }` 형식이고, 400 입력 / 401 인증 / 403 권한 / 404 없음(숨김 포함) / 409 상태·중복 / 429 시도 초과 / 500 처리 중 오류(변경 없음)로 구분합니다.

<!-- section:03 -->
