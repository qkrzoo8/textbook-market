<script setup>
// 교재 목록. 단과대학 안에서는 전공/일반선택 탭, 단과대학 없이는 교양/전공/일반선택 탭으로 나눈다.
import { ref, computed, onMounted } from "vue";
import { api, won, CONDITION_LABEL, CATEGORY_LABEL } from "../api";
import { ui, go, fetchData } from "../ui";
import StatusBadge from "./StatusBadge.vue";
import Icon from "./Icon.vue";

const props = defineProps({ college: { type: String, default: "" }, category: { type: String, default: "" } });
const items = ref([]);
const colleges = ref([]);
const q = ref(ui.route.query.get("q") || "");
const status = ref("");
const sort = ref("latest");
const minPrice = ref("");
const maxPrice = ref("");
const page = ref(1);
const total = ref(0);
const SIZE = 12;
const pages = computed(() => Math.max(1, Math.ceil(total.value / SIZE)));
const course = ref(ui.route.query.get("course") || "");
const courseChips = ref([]);
const loaded = ref(false);

const collegeInfo = computed(() => colleges.value.find((c) => c.code === props.college));
const base = computed(() => (props.college ? `/c/${props.college}` : "/all"));
// 단과대학 안에서는 교양 탭이 없다 (교양은 단과대학과 무관)
const tabs = computed(() =>
  Object.entries(CATEGORY_LABEL).filter(([k]) => !props.college || k !== "GENERAL"),
);
const back = computed(() =>
  props.college
    ? { href: `#/k/${props.category || "MAJOR"}`, label: "← 단과대학 선택" }
    : { href: "#/", label: "← 교양 · 전공 · 일반선택" },
);
const heading = computed(() => {
  if (props.college) return collegeInfo.value?.name || props.college;
  return props.category ? `${CATEGORY_LABEL[props.category]} 교재` : "전체 교재";
});

const load = () =>
  fetchData(async () => {
    items.value = await api.listings({
      q: q.value.trim(),
      status: status.value,
      college: props.college,
      category: props.category,
      course: course.value,
      sort: sort.value,
      minPrice: minPrice.value === "" ? "" : String(minPrice.value),
      maxPrice: maxPrice.value === "" ? "" : String(maxPrice.value),
      page: String(page.value),
      size: String(SIZE),
    });
    total.value = items.value.total ?? items.value.length;
    loaded.value = true;
  });
onMounted(async () => {
  if (props.college || props.category === "GENERAL") {
    if (props.college) colleges.value = await api.colleges().catch(() => []);
    // 판매중 교재가 있는 과목만 바로가기 칩으로
    const list = await api.courses({ college: props.college, category: props.category }).catch(() => []);
    // 같은 이름의 과목이 여러 학과에 있으면 한 번만 보여준다
    const seen = new Set();
    courseChips.value = list.filter((c) => c.onSale > 0 && !seen.has(c.name) && seen.add(c.name));
  }
  load();
});
const pickCourse = (name) => {
  course.value = course.value === name ? "" : name;
  search();
};
// 조건을 바꾸면 1페이지부터
const search = () => {
  page.value = 1;
  load();
};
const goPage = (n) => {
  page.value = n;
  load();
  window.scrollTo({ top: 0, behavior: "smooth" });
};
const tab = (cat) => go(cat ? `${base.value}/${cat}` : base.value);
</script>

<template>
  <section class="hero">
    <p><a :href="back.href">{{ back.label }}</a></p>
    <h1>{{ heading }}</h1>
    <div class="tabs" role="tablist" aria-label="구분">
      <button v-if="!college" role="tab" :aria-selected="!category" :class="['tab', { active: !category }]" @click="tab('')">전체</button>
      <button
        v-for="[k, label] in tabs"
        :key="k"
        role="tab"
        :aria-selected="category === k"
        :class="['tab', { active: category === k }]"
        @click="tab(k)"
      >
        {{ label }}<small v-if="collegeInfo"> {{ collegeInfo.byCategory[k] }}</small>
      </button>
    </div>
    <div v-if="courseChips.length" class="chips" aria-label="과목 바로가기">
      <button
        v-for="c in courseChips"
        :key="c.id"
        type="button"
        :class="['chip-btn', { on: course === c.name }]"
        :aria-pressed="course === c.name"
        @click="pickCourse(c.name)"
      >
        {{ c.name }} <small>{{ c.onSale }}</small>
      </button>
    </div>
    <form class="search" role="search" @submit.prevent="search">
      <input v-model="q" placeholder="교재명, 과목명, 저자로 검색" maxlength="50" aria-label="검색어" />
      <select v-model="status" @change="search" aria-label="판매 상태">
        <option value="">전체 상태</option>
        <option value="ON_SALE">판매중</option>
        <option value="RESERVED">예약중</option>
        <option value="SOLD">거래완료</option>
      </select>
      <button>검색</button>
    </form>
    <form class="filters" @submit.prevent="search">
      <label>정렬
        <select v-model="sort" @change="search">
          <option value="latest">최신순</option>
          <option value="price_asc">낮은 가격순</option>
          <option value="price_desc">높은 가격순</option>
          <option value="popular">찜 많은순</option>
        </select>
      </label>
      <label>가격
        <span class="range">
          <input type="number" v-model="minPrice" min="0" step="1000" placeholder="최소" aria-label="최소 가격" />
          ~
          <input type="number" v-model="maxPrice" min="0" step="1000" placeholder="최대" aria-label="최대 가격" />
        </span>
      </label>
      <button class="secondary">적용</button>
      <span class="muted total">총 {{ total }}권</span>
    </form>
  </section>

  <p v-if="loaded && !items.length" class="card muted">
    조건에 맞는 교재가 없습니다.
    <a :href="`#/sell?${new URLSearchParams({ ...(college && { college }), ...(category && { category }) })}`">첫 교재를 등록해 보세요.</a>
  </p>
  <div class="cards">
    <a v-for="l in items" :key="l.id" :href="`#/listings/${l.id}`" :class="['item', l.status.toLowerCase()]">
      <div class="thumb">
        <img v-if="l.thumbnailUrl" :src="l.thumbnailUrl" alt="" loading="lazy" />
        <Icon v-else name="book" :size="44" />
      </div>
      <div class="row"><StatusBadge :status="l.status" /><span class="price">{{ won(l.price) }}</span></div>
      <h3>{{ l.title }}</h3>
      <p class="muted">
        <small>
          <span v-if="l.category" class="chip">{{ CATEGORY_LABEL[l.category] }}</span>
          {{ [l.college && !college ? l.college.name : "", l.department, l.course].filter(Boolean).join(" · ") }}
        </small>
      </p>
      <p>
        <small>상태 {{ CONDITION_LABEL[l.condition] }} · 판매자 {{ l.sellerName }}</small>
        <small v-if="l.pendingCount"> · 요청 {{ l.pendingCount }}건</small>
        <small v-if="l.hidden" class="danger-text"> · 숨김</small>
      </p>
    </a>
  </div>
  <nav v-if="pages > 1" class="pager" aria-label="페이지">
    <button class="secondary small" :disabled="page <= 1 || ui.busy" @click="goPage(page - 1)">이전</button>
    <span>{{ page }} / {{ pages }}</span>
    <button class="secondary small" :disabled="page >= pages || ui.busy" @click="goPage(page + 1)">다음</button>
  </nav>
</template>
