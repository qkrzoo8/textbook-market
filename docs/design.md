# 설계: 중고 교재 거래 서비스 "책다리"

> **한 문장 정의**: 학생이 다 쓴 교재를 판매 등록하면, 다른 학생이 구매를 요청하고 판매자가 한 명을 골라 예약한 뒤 직거래 후 거래 완료를 기록하는 서비스.

## 1. 사용자와 역할

| 역할 | 할 수 있는 일 |
| --- | --- |
| 비로그인 방문자 | 교재 목록·상세·진행 기록 조회, 검색 |
| 회원(USER) | 판매 등록·수정·삭제·판매 중지, 다른 사람 교재에 구매 요청·취소, 내가 받은 요청 수락·거절, 예약 해제, 거래 완료 |
| 관리자(ADMIN) | 회원 기능 + 부적절한 판매글 숨김/해제, 숨김 글 포함 전체 조회 |

판매자/구매자는 별도 역할이 아니라 **데이터 소유권**으로 구분합니다. 교재의 `seller_id`가 본인이면 판매자, 요청의 `buyer_id`가 본인이면 구매자입니다.

## 2. 교재 분류

교재는 **구분**(`GENERAL` 교양 / `MAJOR` 전공 / `ELECTIVE` 일반선택)을 필수로 가집니다. 교양은 모든 학과 공통이라 **단과대학을 저장하지 않고**(college_id NULL, 학과 빈 값), 전공·일반선택은 **단과대학**(colleges 테이블)이 필수이며 전공이면 학과를 적을 수 있습니다. 이 규칙은 등록·수정 모두 서버의 `placement()` 한 곳에서 정하고, 예전 DB에 단과대학이 붙어 있던 교양 교재는 시작 시 마이그레이션이 비웁니다.

목록 화면은 구분 → (전공·일반선택만) 단과대학 순서로 좁혀 갑니다: 첫 화면 `#/` 구분 카드(`GET /api/categories`) → 교양은 `#/all/GENERAL`, 전공은 `#/k/MAJOR` 단과대학 카드(`GET /api/colleges`의 구분별 수) → `#/c/ENG/MAJOR`. 교양 과목 바로가기는 단과대학과 무관하게 과목명으로 묶습니다.

과목은 `backend-express/seed/courses.csv`(단과대학 코드, 구분, 학과, 과목명)에서 서버 시작 시 읽어 `courses` 테이블에 없는 것만 추가합니다. 판매 등록 화면에서 학과·과목명을 자동완성으로 추천하고, 목록 화면에서는 판매중 교재가 있는 과목을 바로가기 칩으로 보여줍니다. 현재 CSV는 단과대학별 대표 과목 358개이며 전북대 공식 전체 교과목 목록은 아닙니다(학교 홈페이지는 학과마다 형식이 달라 일괄 수집하지 못함). CSV에 줄을 추가하면 확장됩니다.

단과대학 목록은 `backend-express/src/db.js`의 `DEFAULT_COLLEGES`에서 바꿀 수 있고, 서버 시작 시 없는 항목만 추가됩니다. 기존 DB 파일에는 새 컬럼을 `ALTER TABLE`로 추가하는 간단한 마이그레이션이 있습니다.

## 2-1. 상태 전이

### 판매글 (listings.status)

```mermaid
stateDiagram-v2
    [*] --> ON_SALE: 판매 등록 (회원)
    ON_SALE --> RESERVED: 요청 수락 (판매자)
    RESERVED --> ON_SALE: 예약 해제 (판매자) / 예약 취소 (구매자)
    RESERVED --> SOLD: 거래 완료 (판매자)
    ON_SALE --> WITHDRAWN: 판매 중지 (판매자)
    ON_SALE --> [*]: 삭제 (판매자, 요청 기록 없을 때만)
    SOLD --> [*]
    WITHDRAWN --> [*]
```

### 구매 요청 (purchase_requests.status)

```mermaid
stateDiagram-v2
    [*] --> PENDING: 구매 요청 (구매자)
    PENDING --> ACCEPTED: 수락 (판매자)
    PENDING --> REJECTED: 거절 (판매자) / 다른 요청 수락·판매 중지 시 자동
    PENDING --> CANCELED: 취소 (구매자 본인)
    ACCEPTED --> COMPLETED: 거래 완료 (판매자)
    ACCEPTED --> CANCELED: 예약 취소 (구매자 본인)
    ACCEPTED --> REJECTED: 예약 해제 (판매자)
    REJECTED --> [*]
    CANCELED --> [*]
    COMPLETED --> [*]
```

`SOLD`, `WITHDRAWN`, `REJECTED`, `CANCELED`, `COMPLETED`는 **종료 상태**이며 어떤 API로도 바꿀 수 없습니다.

### 신고 (reports.status)

```mermaid
stateDiagram-v2
    [*] --> OPEN: 신고 (판매자가 아닌 회원)
    OPEN --> RESOLVED: 처리 (관리자) — 글 숨김, 같은 글의 다른 OPEN 신고도 함께 처리
    OPEN --> DISMISSED: 기각 (관리자)
    RESOLVED --> [*]
    DISMISSED --> [*]
```

관리자 숨김(`hidden`)은 거래 상태와 독립된 플래그입니다. 숨김 상태에서는 목록·상세에서 사라지고(판매자·관리자 제외) 새 요청과 수락이 막힙니다.

## 3. 행동별 실행 주체와 조건

서버는 모든 상태 변경에서 **인증 → 존재·공개 여부 → 권한 → 상태·조건 → 저장** 순서로 검사합니다. (`backend-express/src/market.js`)

| 행동 | API | 실행 주체 | 허용 조건 | 함께 바뀌는 데이터 (한 트랜잭션) | 거절 응답 |
| --- | --- | --- | --- | --- | --- |
| 판매 등록 | `POST /api/listings` | 회원 | 필수값·가격 범위(0~1,000,000) 유효 | 판매글 + 이력 | 400, 401 |
| 정보 수정 | `PUT /api/listings/:id` | 판매자 | `ON_SALE` | 판매글 + 이력 | 403, 409 |
| 삭제 | `DELETE /api/listings/:id` | 판매자 | `ON_SALE` **그리고** 구매 요청·신고 기록 0건 | 판매글·이력·사진·찜 삭제, 알림은 글 연결만 끊음 | 403, 409 `HAS_REQUESTS`/`HAS_REPORTS` |
| 판매 중지 | `POST /api/listings/:id/withdraw` | 판매자 | `ON_SALE` | 판매글 → `WITHDRAWN`, 대기 요청 전부 `REJECTED` | 403, 409 |
| 구매 요청 | `POST /api/listings/:id/requests` | 판매자가 아닌 회원 | `ON_SALE`, 숨김 아님, 내 진행 중(PENDING/ACCEPTED) 요청 없음 | 요청 + 이력 | 403, 404, 409 `INVALID_STATE`/`DUPLICATE_REQUEST` |
| 요청 수락 | `POST /api/requests/:id/accept` | 판매자 | 요청 `PENDING`, 판매글 `ON_SALE`, 숨김 아님 | 요청 → `ACCEPTED`, 판매글 → `RESERVED`, **같은 교재의 다른 대기 요청 → `REJECTED`**, 이력 | 403, 409 |
| 요청 거절 | `POST /api/requests/:id/reject` | 판매자 | 요청 `PENDING` | 요청 + 이력 | 403, 409 |
| 요청 취소 | `POST /api/requests/:id/cancel` | 요청한 구매자 본인 | 요청 `PENDING` 또는 `ACCEPTED` | 요청 → `CANCELED`, (ACCEPTED였다면) 판매글 → `ON_SALE` | 403, 409 |
| 예약 해제 | `POST /api/listings/:id/release` | 판매자 | 판매글 `RESERVED` | 수락 요청 → `REJECTED`, 판매글 → `ON_SALE` | 403, 409 |
| 거래 완료 | `POST /api/listings/:id/complete` | 판매자 | 판매글 `RESERVED`, 수락 요청 존재 | 요청 → `COMPLETED`, 판매글 → `SOLD` | 403, 409 |
| 사진 올리기 | `POST /api/listings/:id/photos` | 판매자 | `ON_SALE`, JPG·PNG·WebP(파일 내용으로 판단), 장당 5MB, 교재당 5장 | 사진 | 401, 403, 409 `TOO_MANY_PHOTOS`, 413, 415 |
| 사진 삭제 | `DELETE /api/listings/:id/photos/:photoId` | 판매자 | `ON_SALE`, 그 글의 사진 | 사진 | 403, 404, 409 |
| 표지 저장 | `POST /api/listings/:id/cover` | 판매자 | `ON_SALE`, 검색 결과의 표지 주소(허용된 이미지 서버만), 사진 5장 미만 | 사진 | 400, 403, 409, 413, 415, 502 |
| 쪽지 보내기 | `POST /api/requests/:id/messages` | 그 요청의 구매자·판매자 | 요청 `PENDING`·`ACCEPTED`, 글 숨김 아님, 1~500자 | 쪽지 + 상대방 알림 | 400, 403, 404, 409 |
| 후기 작성 | `POST /api/requests/:id/review` | 해당 요청의 구매자 본인 | 요청 `COMPLETED`, 아직 후기 없음 (`reviews.request_id UNIQUE`) | 후기 | 403, 409 `INVALID_STATE`/`DUPLICATE_REVIEW` |
| 신고 | `POST /api/listings/:id/reports` | 판매자가 아닌 회원 | 공개된 글, 같은 글에 내 OPEN 신고 없음 | 신고 | 401, 403, 404, 409 `DUPLICATE_REPORT` |
| 신고 처리 | `POST /api/admin/reports/:id/resolve` | 관리자 | 신고 `OPEN` | 같은 글의 OPEN 신고 전부 → `RESOLVED`, 글 숨김, 이력 | 403, 409 |
| 신고 기각 | `POST /api/admin/reports/:id/dismiss` | 관리자 | 신고 `OPEN` | 신고 → `DISMISSED` | 403, 409 |
| 계정 정지 | `PATCH /api/admin/users/:id/suspension` | 관리자 | 대상이 관리자·본인이 아님, 현재 값과 다름 | 정지 플래그, 대상의 대기 요청 → `CANCELED`, 판매중 글 숨김, 이력 | 403, 409 |
| 숨김/해제 | `PATCH /api/admin/listings/:id/visibility` | 관리자 | 현재 값과 다름 | 판매글 + 이력 | 403, 409 |

### 설계 결정

- **예약 후 수정 금지**: 판매자가 수락한 뒤 가격을 올리면 구매자가 동의한 조건이 바뀌므로, 수정은 `ON_SALE`에서만 허용합니다.
- **삭제 대신 판매 중지**: 구매 요청이 한 번이라도 있었던 교재를 지우면 구매자의 요청 기록이 사라집니다. 그래서 이 경우 삭제를 거절하고 `WITHDRAWN`(비활성화)을 안내합니다.
- **수락 시 다른 요청 자동 거절**: 한 권은 한 명에게만 팔 수 있으므로, 수락·예약·나머지 거절을 하나의 트랜잭션으로 묶었습니다. 중간에 실패하면 모두 되돌립니다.
- **예약이 풀리면 다시 판매중**: 자동 거절된 다른 구매자는 교재가 다시 `ON_SALE`이 되면 새로 요청할 수 있습니다(이전 요청을 되살리지 않음 — 이미 다른 데 샀을 수 있으므로).
- **예약 중에는 판매 중지 불가**: 수락한 구매자와의 약속을 판매자가 한 번에 없애지 못하게, 먼저 예약 해제(수락한 요청 → `REJECTED`, 구매자에게 알림)를 거치도록 했습니다.
- **취소 후 재요청 허용**: "진행 중 요청 1개" 제약은 `PENDING`·`ACCEPTED`에만 거는 부분 UNIQUE 인덱스라, 취소·거절된 요청이 있어도 같은 구매자가 다시 요청할 수 있습니다.
- **쪽지는 요청 단위**: 판매글 전체가 아니라 구매 요청 하나에 묶어, 그 요청의 구매자와 판매자만 보게 했습니다. 따로 채팅방을 만들지 않아도 "누구와의 대화인가"가 요청으로 정해지고, 권한 검사도 요청의 당사자 확인 하나로 끝납니다. 끝난 요청(완료·거절·취소)에는 새 쪽지를 보낼 수 없고 기록은 남습니다. 쪽지함은 이 요청들을 한 화면에 모은 것이고, 안 읽은 수는 `request_message_reads`(요청·사용자별 마지막으로 본 쪽지 id)로 셉니다. 관리자가 열람해도 당사자의 읽음 기록은 바뀌지 않습니다.
- **사진은 DB(BLOB)에 저장**: 파일로 두면 글 삭제·백업 때 파일과 DB가 어긋날 수 있어, 사진을 DB 행으로 저장했습니다. 글 삭제와 같은 트랜잭션에서 지워지고 `VACUUM INTO` 백업에도 함께 들어갑니다. 대신 용량을 아끼려고 화면에서 긴 변 1600px JPEG로 줄여 올립니다(보통 수백 KB).
- **사진 형식은 내용으로 판단**: `Content-Type`이나 파일 이름은 바꿔 보낼 수 있으므로 파일 앞부분(JPEG `FF D8 FF`, PNG 시그니처, `RIFF….WEBP`)을 보고 판단하고, 응답에는 저장한 형식과 `nosniff`를 붙입니다.
- **표지는 서버가 정해진 곳에서만 내려받음**: 화면이 보낸 주소를 서버가 그대로 요청하면 내부 주소(`127.0.0.1` 등)를 대신 읽게 만드는 공격(SSRF)이 가능합니다. 그래서 카카오·Google 이미지 서버 몇 곳의 https 주소만 받고, 리다이렉트로 다른 곳에 도착하면 버리며, 받은 파일도 사진과 똑같이 5MB·형식 검사를 거칩니다. 권한·상태 검사는 내려받기 **전에** 해서, 판매자가 아니면 외부 요청 자체가 일어나지 않습니다.
- **외부 검색은 대체 경로를 둠**: 카카오 키가 없거나 실패·결과 없음이면 Google Books로 찾고, 둘 다 실패하면 502로 알려 사진 직접 올리기로 안내합니다. 표지 찾기는 부가 기능이라 실패해도 판매 등록은 막지 않습니다.
- **완료는 판매자가 기록**: 직거래 후 판매자가 완료를 누릅니다. 구매자 확인 단계는 범위에서 제외했습니다(한계 참고).
- **후기는 완료된 거래에만**: 실제로 거래한 구매자만 평점을 남길 수 있어 허위 평점을 막습니다. 요청 하나당 하나(UNIQUE).

## 4. 중복 요청·일관성 처리

| 상황 | 처리 방법 | 위치 |
| --- | --- | --- |
| 같은 교재에 같은 구매자가 두 번 요청 | 사전 조회로 409, 그리고 **부분 UNIQUE 인덱스** `uq_active_request(listing_id, buyer_id) WHERE status IN ('PENDING','ACCEPTED')`가 최종 방어 | `db.js`, `market.js` |
| 한 교재에 수락이 두 번 | 조건부 UPDATE(`... WHERE status='PENDING'`) 후 바뀐 행이 1개가 아니면 409, 그리고 `uq_one_accepted` 인덱스 | `market.js` `mustChange()` |
| 등록 버튼 연타·네트워크 재전송 | 폼마다 `Idempotency-Key` 헤더(UUID). 같은 키면 처음 응답을 재전송(`Idempotent-Replayed: true`) | `idempotency.js`, `api.js` |
| 화면에서 연타 | 처리 중에는 버튼 비활성화, 새 작업 무시 | `ui.js` `run()` |
| 여러 테이블 변경 중 실패 | `BEGIN IMMEDIATE … COMMIT`, 예외 시 `ROLLBACK`. 테스트에서 고장 주입(failpoint)으로 확인 | `db.js` `transaction()` |
| 같은 이메일 동시 가입 | `users.email UNIQUE` 제약 → 409 | `users.js` |
| 비밀번호 무차별 대입 | 같은 이메일로 10분 안에 5번 실패하면 10분간 429 (`login_failures` 테이블, 성공 시 초기화) | `throttle.js` |

## 4-1. 알림

상태가 바뀌면 상대방에게 알림을 남깁니다. 알림은 상태 변경과 **같은 트랜잭션**에서 저장되므로, 거절(4xx)되거나 롤백된 처리에서는 알림이 생기지 않습니다.

| 사건 | 받는 사람 | 종류 |
| --- | --- | --- |
| 구매 요청 | 판매자 | `REQUEST` |
| 요청 수락 | 수락된 구매자 / 자동 거절된 구매자들 | `ACCEPTED` / `REJECTED` |
| 요청 거절 | 구매자 | `REJECTED` |
| 요청·예약 취소 | 판매자 | `CANCELED` |
| 예약 해제 | 예약했던 구매자 | `RELEASED` |
| 거래 완료 | 구매자 (후기 요청) | `COMPLETED` |
| 판매 중지 | 대기중이던 구매자들 | `REJECTED` |
| 신고 처리로 숨김 | 판매자 | `HIDDEN` |
| 찜한 교재 가격 인하 | 찜한 사람들 | `PRICE_DROP` |
| 쪽지 | 요청의 상대방(구매자↔판매자) | `MESSAGE` |

화면은 30초마다 안 읽은 수를 확인합니다(실시간 푸시는 범위 밖).

## 4-2. 운영·보안 처리

| 항목 | 내용 |
| --- | --- |
| 보안 헤더 | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, CSP(`default-src 'self'`) |
| 비밀정보 | JWT 키·시드 비밀번호는 `.env`에만, `.env`는 `.gitignore` |
| 요청 기록 | 방법·경로·상태·처리 시간 (`ACCESS_LOG`) |
| 종료 | SIGTERM 시 진행 중 요청을 마치고 DB를 닫은 뒤 종료 |
| 백업 | `deploy/backup.sh` (VACUUM INTO, 실행 중에도 일관된 사본) |
| 상태 확인 | `GET /api/health` 가 DB 쿼리까지 확인 |

## 5. 데이터 모델 (ERD)

```mermaid
erDiagram
    users ||--o{ listings : "판매"
    colleges ||--o{ listings : "분류"
    colleges ||--o{ courses : "개설"
    users ||--o{ notifications : "받음"
    users ||--o{ favorites : "찜"
    listings ||--o{ favorites : "찜됨"
    users ||--o{ purchase_requests : "요청"
    listings ||--o{ purchase_requests : "받음"
    listings ||--o{ listing_events : "이력"
    users ||--o{ listing_events : "행위자"
    listings ||--o{ reports : "신고됨"
    purchase_requests ||--o| reviews : "후기"
    purchase_requests ||--o{ request_messages : "쪽지"
    purchase_requests ||--o{ request_message_reads : "읽음 기록"
    users ||--o{ request_messages : "보냄"
    listings ||--o{ listing_photos : "사진"
    users ||--o{ reports : "신고"
    users {
        int id PK
        text email UK
        text name
        blob password_salt
        blob password_hash "scrypt 32B"
        text role "USER | ADMIN"
        int suspended "0 | 1"
        text created_at
    }
    colleges {
        int id PK
        text code UK "ENG, SOC ..."
        text name
        int sort_order
    }
    courses {
        int id PK
        int college_id FK
        text category
        text department
        text name
    }
    listings {
        int id PK
        int seller_id FK
        int college_id FK
        text category "GENERAL | MAJOR | ELECTIVE"
        text department
        text title
        text author
        text course
        text condition "A | B | C"
        int price "0~1,000,000"
        text description
        text status "ON_SALE | RESERVED | SOLD | WITHDRAWN"
        int hidden "0 | 1"
        text hidden_reason
        text created_at
        text updated_at
    }
    purchase_requests {
        int id PK
        int listing_id FK
        int buyer_id FK
        text message
        text status "PENDING | ACCEPTED | REJECTED | CANCELED | COMPLETED"
        text created_at
        text updated_at
    }
    listing_events {
        int id PK
        int listing_id FK
        int actor_id FK
        text action
        text detail
        text created_at
    }
    reports {
        int id PK
        int listing_id FK
        int reporter_id FK
        text reason "FAKE | INAPPROPRIATE | SPAM | OTHER"
        text detail
        text status "OPEN | RESOLVED | DISMISSED"
        int handled_by FK
        text resolution_note
        text created_at
        text handled_at
    }
    reviews {
        int id PK
        int request_id FK "UNIQUE"
        int listing_id FK
        int seller_id FK
        int buyer_id FK
        int rating "1~5"
        text comment
        text created_at
    }
    request_messages {
        int id PK
        int request_id FK
        int sender_id FK
        text body "1~500자"
        text created_at
    }
    listing_photos {
        int id PK
        int listing_id FK
        text mime "jpeg|png|webp"
        int size
        blob data
        text created_at
    }
    favorites {
        int user_id PK
        int listing_id PK
        text created_at
    }
    notifications {
        int id PK
        int user_id FK
        text type
        int listing_id FK
        text message
        text read_at
        text created_at
    }
    idempotency_keys {
        int user_id PK
        text key PK
        text scope
        int status_code
        text body
        text created_at
    }
```

## 6. API 목록

오류 응답은 모두 `{ "code": "...", "message": "..." }` 형식입니다 (과제 2와 동일).

| 메서드 | 경로 | 인증 | 설명 |
| --- | --- | --- | --- |
| GET | `/api/health` | - | 상태 확인 |
| POST | `/api/auth/signup` | - | 회원가입 `{email, name, password}` → 201 + 토큰 |
| POST | `/api/auth/login` | - | 로그인 → 토큰 |
| GET | `/api/me` | 필요 | 내 정보 |
| PATCH | `/api/me` | 필요 | 이름 변경 `{name}` |
| POST | `/api/me/password` | 필요 | 비밀번호 변경 `{currentPassword, newPassword}` → 204 |
| GET | `/api/me/listings` | 필요 | 내 판매글 |
| GET | `/api/me/requests` | 필요 | 내 구매 요청 |
| GET | `/api/categories` | - | 교양·전공·일반선택별 판매중 교재 수 |
| GET | `/api/colleges` | - | 단과대학 목록과 판매중 교재 수(전공·일반선택별) |
| GET | `/api/colleges/:code/departments` | - | 단과대학의 학과 목록 |
| GET | `/api/courses?college=&category=&department=&q=` | - | 과목 검색 (판매중 교재 수 포함) |
| GET | `/api/listings?q=&status=&college=&category=&course=&minPrice=&maxPrice=&sort=&page=&size=` | 선택 | 목록. `sort`=latest·price_asc·price_desc·popular, `size` 최대 50, 전체 개수는 `X-Total-Count` 헤더 (관리자는 `includeHidden=1`) |
| GET | `/api/listings/:id` | 선택 | 상세 (로그인 시 `myRequest` 포함) |
| GET | `/api/listings/:id/events` | 선택 | 진행 기록 |
| GET | `/api/listings/:id/requests` | 필요 | 판매자·관리자: 전체 / 그 외: 내 요청만 |
| POST | `/api/listings` | 필요 | 판매 등록 (`Idempotency-Key` 지원) |
| PUT | `/api/listings/:id` | 필요 | 정보 수정 |
| DELETE | `/api/listings/:id` | 필요 | 삭제 |
| POST | `/api/listings/:id/withdraw` | 필요 | 판매 중지 |
| POST | `/api/listings/:id/release` | 필요 | 예약 해제 |
| POST | `/api/listings/:id/complete` | 필요 | 거래 완료 |
| POST | `/api/listings/:id/requests` | 필요 | 구매 요청 `{message}` (`Idempotency-Key` 지원) |
| POST | `/api/requests/:id/accept` | 필요 | 수락 |
| POST | `/api/requests/:id/reject` | 필요 | 거절 |
| POST | `/api/requests/:id/cancel` | 필요 | 취소 |
| PATCH | `/api/admin/listings/:id/visibility` | 관리자 | `{hidden, reason}` |
| GET | `/api/me/notifications?unread=1` | 필요 | 내 알림 (최근 50개) |
| GET | `/api/me/notifications/unread-count` | 필요 | 안 읽은 알림 수 |
| POST | `/api/me/notifications/:id/read` | 필요 | 읽음 (본인 알림만) |
| POST | `/api/me/notifications/read-all` | 필요 | 모두 읽음 |
| PUT | `/api/listings/:id/favorite` | 필요 | 찜 (멱등, 본인 교재 불가) |
| DELETE | `/api/listings/:id/favorite` | 필요 | 찜 해제 (멱등) |
| GET | `/api/me/favorites` | 필요 | 내가 찜한 교재 |
| POST | `/api/listings/:id/photos` | 필요 | 사진 올리기 (본문에 이미지 파일 그대로, 장당 5MB) → `{id, url}` |
| DELETE | `/api/listings/:id/photos/:photoId` | 필요 | 사진 삭제 |
| GET | `/api/photos/:id` | - | 사진 보기 (숨김 글의 사진은 404) |
| GET | `/api/books/search?q=` | 필요 | 표지 찾기 (카카오 → Google Books) → `{source, items}` |
| POST | `/api/listings/:id/cover` | 필요 | 고른 표지를 사진으로 저장 `{url}` |
| GET | `/api/me/messages` | 필요 | 쪽지함: 내가 참여한 대화(상대·마지막 쪽지·안 읽은 수) |
| GET | `/api/me/messages/unread-count` | 필요 | 안 읽은 쪽지 수 (사이드바 숫자) |
| GET | `/api/requests/:id/messages` | 필요 | 쪽지 목록 (당사자·관리자) → `{items, canSend}`. 당사자가 열면 읽음 기록 |
| POST | `/api/requests/:id/messages` | 필요 | 쪽지 보내기 `{body}` |
| POST | `/api/requests/:id/review` | 필요 | 거래 후기 `{rating 1~5, comment}` |
| GET | `/api/users/:id/reviews` | - | 판매자가 받은 후기·평균 평점 |
| POST | `/api/listings/:id/reports` | 필요 | 신고 `{reason, detail}` |
| GET | `/api/admin/users?q=` | 관리자 | 회원 목록과 활동 수 |
| PATCH | `/api/admin/users/:id/suspension` | 관리자 | 계정 정지/해제 `{suspended}` |
| GET | `/api/admin/stats` | 관리자 | 운영 통계 |
| GET | `/api/admin/reports?status=` | 관리자 | 신고 목록 (대기 중 먼저) |
| POST | `/api/admin/reports/:id/resolve` | 관리자 | 신고 처리 + 글 숨김 `{note}` |
| POST | `/api/admin/reports/:id/dismiss` | 관리자 | 신고 기각 `{note}` |

상태 코드: 400 입력 오류, 401 인증 필요·만료, 403 권한 없음, 404 없음(숨김 포함), 409 상태·중복 충돌, 413 본문이 너무 큼(사진 5MB), 415 지원하지 않는 사진 형식, 422 Idempotency 키 재사용 오류, 429 로그인 시도 초과, 500 처리 중 오류(변경 없음), 502 외부 책 검색·표지 서버 오류.

## 7. 구현하지 않은 것 / 한계

- 결제는 범위 밖입니다(학내 직거래 전제). 쪽지는 30초마다 새로 확인하는 방식이라 실시간 채팅은 아닙니다.
- 숨김 처리된 글의 사진은 `<img>`가 토큰을 보내지 않기 때문에 판매자에게도 보이지 않습니다.
- 거래 완료는 판매자 단독 기록이며, 구매자 확인 단계는 없습니다. 대신 완료 후 구매자가 후기(평점)를 남겨 판매자 신뢰도를 보여줍니다.
- JWT는 탭의 sessionStorage에 저장합니다. 토큰 폐기(서버 측 로그아웃) 목록은 없어 만료 시간(기본 2시간)까지 유효합니다.
- 계정 정지 시 이미 예약중(ACCEPTED)인 거래는 자동으로 풀지 않습니다. 상대방이 취소하거나 관리자가 글을 숨겨 정리합니다.
- 로그인 시도 제한은 이메일 기준이라, 여러 이메일을 번갈아 시도하는 공격(IP 기준 제한)은 막지 않습니다.
- Node 단일 프로세스와 SQLite 파일 하나를 전제로 합니다. 여러 서버로 확장하면 DB 교체가 필요합니다.
