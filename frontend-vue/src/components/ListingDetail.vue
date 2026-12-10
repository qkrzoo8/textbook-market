<script setup>
import { ref, computed, onMounted } from "vue";
import { api, getSession, newIdempotencyKey, won, when, stars, CONDITION_LABEL, CATEGORY_LABEL, ACTION_LABEL } from "../api";
import { ui, run, go, fetchData, notify } from "../ui";
import StatusBadge from "./StatusBadge.vue";
import ReportBox from "./ReportBox.vue";
import ReviewForm from "./ReviewForm.vue";
import RequestChat from "./RequestChat.vue";

const props = defineProps({ id: { type: Number, required: true } });
const listing = ref(null);
const requests = ref([]);
const photoIndex = ref(0);
// 판매자가 쪽지 창을 연 요청 id
const openChats = ref(new Set());
function toggleChat(id) {
  const s = new Set(openChats.value);
  s.has(id) ? s.delete(id) : s.add(id);
  openChats.value = s;
}
const events = ref([]);
const message = ref("");
const hideReason = ref("");
let requestKey = newIdempotencyKey();

const me = computed(() => getSession().user);
const isSeller = computed(() => me.value && listing.value && me.value.id === listing.value.sellerId);
const isAdmin = computed(() => me.value?.role === "ADMIN");
const myActive = computed(() =>
  ["PENDING", "ACCEPTED"].includes(listing.value?.myRequest?.status) ? listing.value.myRequest : null,
);

async function load() {
  listing.value = await api.listing(props.id);
  if (photoIndex.value >= (listing.value.photos?.length || 0)) photoIndex.value = 0;
  events.value = await api.events(props.id);
  requests.value = me.value ? await api.requests(props.id) : [];
}
onMounted(() =>
  fetchData(load).then((ok) => {
    if (!ok && !listing.value) go("/");
  }),
);

// 상태를 바꾸는 모든 버튼: 서버 처리 후 최신 상태를 다시 읽어 화면과 DB를 맞춘다
const act = (fn, success, confirmText) => {
  if (confirmText && !confirm(confirmText)) return;
  return run(async () => {
    try {
      await fn();
    } finally {
      await load().catch(() => {});
    }
  }, success);
};

function sendRequest() {
  act(async () => {
    await api.requestBuy(props.id, message.value, requestKey);
    message.value = "";
    requestKey = newIdempotencyKey();
  }, "구매 요청을 보냈습니다. 판매자가 수락하면 예약됩니다.");
}
function toggleFavorite() {
  run(async () => {
    const r = listing.value.favorited ? await api.unfavorite(props.id) : await api.favorite(props.id);
    listing.value.favorited = r.favorited;
    listing.value.favoriteCount = r.count;
  });
}
function remove() {
  if (!confirm("이 판매글을 삭제할까요? 되돌릴 수 없습니다.")) return;
  run(async () => {
    await api.deleteListing(props.id);
    go("/my/listings");
  }, "판매글을 삭제했습니다.");
}
// 같은 수업 친구에게 보낼 수 있게 글 주소를 복사한다 (클립보드 API가 없으면 주소를 보여줌)
async function copyLink() {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    notify("글 주소를 복사했습니다.", "ok");
  } catch {
    notify(`이 주소를 복사해 공유하세요: ${url}`);
  }
}
const accepted = computed(() => requests.value.find((r) => r.status === "ACCEPTED"));
</script>

<template>
  <p><a href="javascript:history.back()">← 뒤로</a></p>
  <div v-if="listing" class="grid">
    <section class="card">
      <div class="row">
        <StatusBadge :status="listing.status" />
        <span v-if="listing.hidden" class="badge hidden">숨김</span>
        <button
          v-if="me && !isSeller"
          :class="['heart', { on: listing.favorited }]"
          :aria-pressed="listing.favorited"
          :disabled="ui.busy"
          @click="toggleFavorite"
        >
          {{ listing.favorited ? "♥" : "♡" }} 찜 {{ listing.favoriteCount }}
        </button>
        <span v-else class="muted"><small>♥ {{ listing.favoriteCount }}</small></span>
        <button class="secondary small" type="button" @click="copyLink">링크 복사</button>
      </div>
      <figure v-if="listing.photos?.length" class="gallery">
        <a :href="listing.photos[photoIndex]?.url" target="_blank" rel="noopener">
          <img :src="listing.photos[photoIndex]?.url" :alt="`${listing.title} 사진 ${photoIndex + 1}`" />
        </a>
        <figcaption v-if="listing.photos.length > 1" class="thumbs">
          <button
            v-for="(p, i) in listing.photos"
            :key="p.id"
            type="button"
            :class="{ on: i === photoIndex }"
            :aria-label="`사진 ${i + 1} 보기`"
            :aria-pressed="i === photoIndex"
            @click="photoIndex = i"
          >
            <img :src="p.url" alt="" />
          </button>
        </figcaption>
      </figure>
      <h1>{{ listing.title }}</h1>
      <p class="price big">{{ won(listing.price) }}</p>
      <dl class="facts">
        <dt>구분</dt>
        <dd>
          <a v-if="listing.category === 'GENERAL'" href="#/all/GENERAL" class="chip">교양</a>
          <template v-else>
            <span v-if="listing.category" class="chip">{{ CATEGORY_LABEL[listing.category] }}</span>
            <a v-if="listing.college" :href="`#/c/${listing.college.code}/${listing.category || ''}`">{{ listing.college.name }}</a>
            <small v-if="listing.department" class="muted"> {{ listing.department }}</small>
          </template>
        </dd>
        <dt>과목</dt><dd>{{ listing.course || "-" }}</dd>
        <dt>저자</dt><dd>{{ listing.author || "-" }}</dd>
        <dt>책 상태</dt><dd>{{ CONDITION_LABEL[listing.condition] }}</dd>
        <dt>판매자</dt>
        <dd>
          <a :href="`#/users/${listing.sellerId}`">{{ listing.sellerName }}</a>
          <span v-if="listing.sellerReviewCount" class="stars" :title="`평균 ${listing.sellerRating}점`">
            {{ stars(listing.sellerRating) }}</span>
          <small class="muted"> 후기 {{ listing.sellerReviewCount }}개</small>
        </dd>
        <dt>등록일</dt><dd>{{ when(listing.createdAt) }}</dd>
      </dl>
      <p class="content">{{ listing.description || "설명이 없습니다." }}</p>
      <p v-if="listing.hidden && listing.hiddenReason" class="banner">숨김 사유: {{ listing.hiddenReason }}</p>

      <h2>진행 기록</h2>
      <ol class="timeline">
        <li v-for="e in events" :key="e.id">
          <strong>{{ ACTION_LABEL[e.action] || e.action }}</strong> · {{ e.actorName }}
          <small> {{ when(e.createdAt) }}</small>
          <div v-if="e.detail"><small class="muted">{{ e.detail }}</small></div>
        </li>
      </ol>
    </section>

    <aside>
      <!-- 비로그인 -->
      <section v-if="!me" class="card">
        <p>구매 요청을 하려면 로그인하세요.</p>
        <a class="button" href="#/login">로그인 / 회원가입</a>
      </section>

      <!-- 판매자 -->
      <template v-else-if="isSeller">
        <section class="card">
          <h2>판매자 메뉴</h2>
          <template v-if="listing.status === 'ON_SALE'">
            <p class="muted"><small>요청을 수락하면 예약중이 되고, 나머지 대기 요청은 자동으로 거절됩니다.</small></p>
            <div class="actions">
              <a class="button secondary" :href="`#/listings/${listing.id}/edit`">정보 수정</a>
              <button class="secondary" :disabled="ui.busy"
                @click="act(() => api.withdraw(listing.id), '판매를 중지했습니다.', '판매를 중지할까요? 대기중인 요청은 모두 거절되고 다시 판매할 수 없습니다.')">
                판매 중지
              </button>
              <button class="danger" :disabled="ui.busy" @click="remove">삭제</button>
            </div>
          </template>
          <template v-else-if="listing.status === 'RESERVED'">
            <p>
              <strong>{{ accepted?.buyerName }}</strong>님과 예약중입니다. 직거래 후 거래 완료를 눌러주세요.
            </p>
            <div class="actions">
              <button :disabled="ui.busy"
                @click="act(() => api.complete(listing.id), '거래를 완료했습니다.', '거래 완료 처리할까요? 이후에는 변경할 수 없습니다.')">
                거래 완료
              </button>
              <button class="secondary" :disabled="ui.busy"
                @click="act(() => api.release(listing.id), '예약을 해제했습니다. 다시 판매중입니다.', '예약을 해제하고 다시 판매중으로 바꿀까요?')">
                예약 해제
              </button>
            </div>
          </template>
          <p v-else class="muted">종료된 거래입니다. 더 이상 변경할 수 없습니다.</p>
        </section>

        <section class="card">
          <h2>받은 구매 요청 <small>{{ requests.length }}건</small></h2>
          <p v-if="!requests.length" class="muted">아직 요청이 없습니다.</p>
          <div v-for="r in requests" :key="r.id" class="req">
            <div class="row">
              <strong>{{ r.buyerName }}</strong>
              <StatusBadge :status="r.status" kind="request" />
            </div>
            <p v-if="r.message" class="content"><small>{{ r.message }}</small></p>
            <small class="muted">{{ when(r.createdAt) }}</small>
            <div class="actions">
              <button class="small secondary" type="button" :aria-expanded="openChats.has(r.id)" @click="toggleChat(r.id)">
                {{ openChats.has(r.id) ? "쪽지 닫기" : "쪽지" }}
              </button>
            </div>
            <RequestChat v-if="openChats.has(r.id)" :request-id="r.id" />
            <div v-if="r.status === 'PENDING' && listing.status === 'ON_SALE'" class="actions">
              <button class="small" :disabled="ui.busy"
                @click="act(() => api.accept(r.id), `${r.buyerName}님의 요청을 수락했습니다. 예약중입니다.`)">수락</button>
              <button class="small secondary" :disabled="ui.busy"
                @click="act(() => api.reject(r.id), '요청을 거절했습니다.')">거절</button>
            </div>
          </div>
        </section>
      </template>

      <!-- 구매자 -->
      <section v-else class="card">
        <h2>구매하기</h2>
        <template v-if="myActive">
          <p>
            내 요청 상태: <StatusBadge :status="myActive.status" kind="request" />
          </p>
          <p v-if="myActive.status === 'ACCEPTED'" class="banner">판매자가 수락했습니다. 직거래 약속을 잡으세요.</p>
          <button class="secondary" :disabled="ui.busy"
            @click="act(() => api.cancel(myActive.id), '구매 요청을 취소했습니다.', myActive.status === 'ACCEPTED' ? '예약을 취소할까요? 교재는 다시 판매중이 됩니다.' : '구매 요청을 취소할까요?')">
            {{ myActive.status === "ACCEPTED" ? "예약 취소" : "요청 취소" }}
          </button>
          <h3>판매자와 쪽지</h3>
          <RequestChat :request-id="myActive.id" />
        </template>
        <template v-else-if="listing.status === 'ON_SALE' && !listing.hidden">
          <p v-if="listing.myRequest" class="muted">
            <small>이전 요청: <StatusBadge :status="listing.myRequest.status" kind="request" /></small>
          </p>
          <form @submit.prevent="sendRequest">
            <label>판매자에게 남길 말 (선택)
              <textarea v-model="message" maxlength="300" placeholder="예: 내일 오후 3시 공대 앞 가능해요"></textarea>
            </label>
            <button :disabled="ui.busy">구매 요청 보내기</button>
          </form>
        </template>
        <template v-else-if="listing.myRequest?.status === 'COMPLETED'">
          <p class="banner">이 교재를 구매했습니다.</p>
          <p v-if="listing.myRequest.review">남긴 평점: <span class="stars">{{ stars(listing.myRequest.review.rating) }}</span></p>
          <ReviewForm v-else :request-id="listing.myRequest.id" @done="load" />
          <details>
            <summary>판매자와 주고받은 쪽지</summary>
            <RequestChat :request-id="listing.myRequest.id" />
          </details>
        </template>
        <p v-else-if="listing.status === 'RESERVED'" class="muted">다른 구매자와 예약중이라 새 요청을 받을 수 없습니다.</p>
        <p v-else class="muted">판매가 끝난 교재입니다.</p>
      </section>

      <ReportBox v-if="me && !isSeller && !listing.hidden" :listing-id="listing.id" />

      <!-- 관리자 -->
      <section v-if="isAdmin" class="card admin">
        <h2>관리자</h2>
        <template v-if="!listing.hidden">
          <label>숨김 사유<input v-model="hideReason" maxlength="200" placeholder="예: 허위 매물 신고" /></label>
          <button class="danger" :disabled="ui.busy"
            @click="act(() => api.setHidden(listing.id, true, hideReason), '판매글을 숨겼습니다.')">숨기기</button>
        </template>
        <button v-else :disabled="ui.busy"
          @click="act(() => api.setHidden(listing.id, false, ''), '숨김을 해제했습니다.')">숨김 해제</button>
      </section>
    </aside>
  </div>
</template>
