<script setup>
import { ref, computed, watchEffect } from "vue";
import { getSession, onSessionChange, clearSession } from "./api";
import { ui, go, notify } from "./ui";
import AuthPanel from "./components/AuthPanel.vue";
import ListingList from "./components/ListingList.vue";
import ListingDetail from "./components/ListingDetail.vue";
import ListingForm from "./components/ListingForm.vue";
import MyListings from "./components/MyListings.vue";
import MyRequests from "./components/MyRequests.vue";
import AdminPanel from "./components/AdminPanel.vue";
import CollegePicker from "./components/CollegePicker.vue";
import CategoryPicker from "./components/CategoryPicker.vue";
import NotificationBell from "./components/NotificationBell.vue";
import Icon from "./components/Icon.vue";
import NotificationList from "./components/NotificationList.vue";
import MyFavorites from "./components/MyFavorites.vue";
import AccountPage from "./components/AccountPage.vue";
import SellerReviews from "./components/SellerReviews.vue";

const user = ref(getSession().user);
onSessionChange((s) => (user.value = s.user));

const view = computed(() => {
  const [a, b, c] = ui.route.parts;
  if (!a) return { name: "home" };
  if (a === "all") return { name: "list", category: b };
  // 전공·일반선택은 단과대학을 먼저 고른다 (교양은 #/all/GENERAL 로 바로 목록)
  if (a === "k" && (b === "MAJOR" || b === "ELECTIVE")) return { name: "colleges", category: b };
  if (a === "c" && b) return { name: "list", college: b, category: c };
  if (a === "login") return { name: "login" };
  if (a === "sell") return { name: "form" };
  if (a === "listings" && b && c === "edit") return { name: "form", id: Number(b) };
  if (a === "listings" && b) return { name: "detail", id: Number(b) };
  if (a === "my" && b === "listings") return { name: "myListings" };
  if (a === "my" && b === "requests") return { name: "myRequests" };
  if (a === "my" && b === "favorites") return { name: "myFavorites" };
  if (a === "admin") return { name: "admin" };
  if (a === "notifications") return { name: "notifications" };
  if (a === "me") return { name: "account" };
  if (a === "users" && b) return { name: "seller", id: Number(b) };
  return { name: "notFound" };
});
// 화면마다 브라우저 탭 제목을 바꿔 뒤로가기 기록과 스크린리더에서 구분되게 한다
const TITLES = {
  home: "교양·전공·일반선택",
  colleges: "단과대학 선택",
  list: "교재 목록",
  detail: "교재 상세",
  form: "판매 등록",
  login: "로그인",
  myListings: "내 판매",
  myRequests: "내 구매 요청",
  myFavorites: "찜한 교재",
  notifications: "알림",
  account: "내 정보",
  admin: "관리자",
  seller: "판매자 후기",
  notFound: "없는 페이지",
};
watchEffect(() => (document.title = `${TITLES[view.value.name] || "책다리"} | 책다리`));
const needsLogin = computed(() => ["form", "myListings", "myRequests", "myFavorites", "admin", "notifications", "account"].includes(view.value.name));

const mainEl = ref(null);
const focusMain = () => mainEl.value?.focus();
function logout() {
  clearSession();
  notify("로그아웃했습니다.");
  go("/");
}
</script>

<template>
  <a class="skip" href="#main" @click.prevent="focusMain">본문으로 건너뛰기</a>
  <div v-if="ui.busy || ui.loading" class="busy-bar" role="progressbar" aria-label="처리 중"></div>
  <div class="shell">
    <aside class="sidebar">
      <a class="brand" href="#/"><span class="brand-mark"><Icon name="book" :size="20" /></span>책다리</a>
      <nav aria-label="주 메뉴">
        <a href="#/" :class="{ on: ['home', 'colleges', 'list'].includes(view.name) }"><Icon name="grid" />교재 찾기</a>
        <template v-if="user">
          <a href="#/sell" :class="{ on: view.name === 'form' }"><Icon name="plus" />판매 등록</a>
          <a href="#/my/listings" :class="{ on: view.name === 'myListings' }"><Icon name="tag" />내 판매</a>
          <a href="#/my/requests" :class="{ on: view.name === 'myRequests' }"><Icon name="bag" />내 구매 요청</a>
          <a href="#/my/favorites" :class="{ on: view.name === 'myFavorites' }"><Icon name="heart" />찜</a>
          <a v-if="user.role === 'ADMIN'" href="#/admin" :class="{ on: view.name === 'admin' }"><Icon name="shield" />관리자</a>
        </template>
      </nav>
      <div v-if="user" class="side-foot">
        <a href="#/me" :class="{ on: view.name === 'account' }"><Icon name="user" />내 정보</a>
        <button class="plain" @click="logout"><Icon name="logout" />로그아웃</button>
      </div>
      <p v-else class="side-foot muted"><small>중고 교재 거래<br />선배 교재, 후배에게</small></p>
    </aside>

    <div class="column">
      <header class="top">
        <p class="hello">{{ user ? `안녕하세요, ${user.name}님!` : "책다리에 오신 걸 환영해요" }}</p>
        <div class="top-actions">
          <template v-if="user">
            <a href="#/sell" class="button pill"><Icon name="plus" :size="16" />판매 등록</a>
            <NotificationBell :key="user.id" />
            <a href="#/me" class="me-link avatar" :title="user.name"
              >{{ user.name.slice(0, 1) }}<span class="sr-only">{{ user.name }}</span><em v-if="user.role === 'ADMIN'" class="sr-only"> · 관리자</em></a
            >
          </template>
          <a v-else href="#/login" class="button pill">로그인 / 회원가입</a>
        </div>
      </header>

  <main id="main" tabindex="-1" ref="mainEl">
    <div v-if="ui.message" :role="ui.kind === 'error' ? 'alert' : 'status'" :class="['message', ui.kind]">
      {{ ui.message }} <button class="link" @click="ui.message = ''" aria-label="닫기">✕</button>
    </div>

    <AuthPanel v-if="view.name === 'login' || (needsLogin && !user)" />
    <template v-else>
      <CategoryPicker v-if="view.name === 'home'" />
      <CollegePicker v-else-if="view.name === 'colleges'" :category="view.category" :key="view.category" />
      <ListingList
        v-else-if="view.name === 'list'"
        :college="view.college"
        :category="view.category"
        :key="ui.route.path + ui.route.query"
      />
      <ListingDetail v-else-if="view.name === 'detail'" :id="view.id" :key="view.id" />
      <ListingForm v-else-if="view.name === 'form'" :id="view.id" :key="view.id || 'new'" />
      <SellerReviews v-else-if="view.name === 'seller'" :id="view.id" :key="view.id" />
      <NotificationList v-else-if="view.name === 'notifications'" />
      <AccountPage v-else-if="view.name === 'account'" :key="user.id" />
      <MyFavorites v-else-if="view.name === 'myFavorites'" />
      <MyListings v-else-if="view.name === 'myListings'" />
      <MyRequests v-else-if="view.name === 'myRequests'" />
      <AdminPanel v-else-if="view.name === 'admin' && user?.role === 'ADMIN'" />
      <section v-else-if="view.name === 'notFound'" class="card narrow">
        <h1>페이지를 찾을 수 없습니다</h1>
        <p class="muted">주소가 바뀌었거나 없는 화면입니다.</p>
        <a class="button" href="#/">처음으로</a>
      </section>
      <p v-else class="card">관리자만 볼 수 있는 화면입니다.</p>
    </template>
  </main>
    </div>
  </div>
</template>
