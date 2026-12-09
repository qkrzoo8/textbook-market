<script setup>
import { reactive, ref, onMounted, watch } from "vue";
import { api, newIdempotencyKey, CONDITION_LABEL, CATEGORY_LABEL, won } from "../api";
import { ui, run, go, fetchData } from "../ui";

const props = defineProps({ id: { type: Number, default: undefined } });
const form = reactive({
  title: "",
  author: "",
  course: "",
  college: "",
  category: "MAJOR",
  department: "",
  condition: "B",
  price: 10000,
  description: "",
});
const colleges = ref([]);
const departments = ref([]);
const courseOptions = ref([]);

// 단과대학을 바꾸면 학과 목록, 단과대학·구분·학과를 바꾸면 과목 자동완성 목록을 다시 불러온다
watch(
  () => form.college,
  async (code) => (departments.value = code ? await api.departments(code).catch(() => []) : []),
);
watch(
  () => [form.college, form.category, form.department],
  async ([college, category, department]) => {
    if (!college) return (courseOptions.value = []);
    const list = await api
      .courses({ college, category, department: category === "MAJOR" ? department : "" })
      .catch(() => []);
    // 교양은 공통·기타 과목도 함께 추천
    const common = category === "GENERAL" && college !== "ETC" ? await api.courses({ college: "ETC", category }).catch(() => []) : [];
    courseOptions.value = [...new Set([...list, ...common].map((c) => c.name))];
  },
);
const ready = ref(!props.id);
// 이 폼 한 번에 대한 키. 버튼을 여러 번 눌러도 교재는 하나만 등록된다.
const key = newIdempotencyKey();

onMounted(async () => {
  colleges.value = await api.colleges().catch(() => []);
  // 목록에서 단과대학을 고른 상태로 왔다면 미리 채운다
  const pre = new URLSearchParams(location.hash.split("?")[1] || "").get("college");
  if (pre && !props.id) form.college = pre;
  if (!props.id) return;
  fetchData(async () => {
    const l = await api.listing(props.id);
    if (l.status !== "ON_SALE") throw new Error("판매중인 교재만 수정할 수 있습니다.");
    Object.assign(form, {
      title: l.title,
      author: l.author,
      course: l.course,
      college: l.college?.code || "",
      category: l.category || "MAJOR",
      department: l.department || "",
      condition: l.condition,
      price: l.price,
      description: l.description,
    });
    ready.value = true;
  }).then((ok) => !ok && go(`/listings/${props.id}`));
});

function save() {
  const input = { ...form, price: Number(form.price), department: form.category === "MAJOR" ? form.department : "" };
  run(async () => {
    const saved = props.id ? await api.updateListing(props.id, input) : await api.createListing(input, key);
    go(`/listings/${saved.id}`);
  }, props.id ? "판매 정보를 수정했습니다." : "판매 등록을 완료했습니다.");
}
</script>

<template>
  <section v-if="ready" class="card narrow">
    <h1>{{ id ? "판매 정보 수정" : "교재 판매 등록" }}</h1>
    <form @submit.prevent="save">
      <label>교재명 *<input v-model="form.title" required maxlength="100" /></label>
      <div class="two">
        <label>단과대학 *
          <select v-model="form.college" required>
            <option value="" disabled>선택하세요</option>
            <option v-for="c in colleges" :key="c.code" :value="c.code">{{ c.name }}</option>
          </select>
        </label>
        <fieldset class="segmented">
          <legend>구분 *</legend>
          <label v-for="(label, k) in CATEGORY_LABEL" :key="k" :class="{ on: form.category === k }">
            <input type="radio" name="category" :value="k" v-model="form.category" />{{ label }}
          </label>
        </fieldset>
      </div>
      <label v-if="form.category === 'MAJOR'">학과
        <input v-model="form.department" maxlength="40" list="department-options" placeholder="목록에서 고르거나 직접 입력" />
        <datalist id="department-options"><option v-for="d in departments" :key="d" :value="d" /></datalist>
      </label>
      <div class="two">
        <label>과목명
          <input v-model="form.course" maxlength="60" list="course-options" placeholder="목록에서 고르거나 직접 입력" />
          <datalist id="course-options"><option v-for="c in courseOptions" :key="c" :value="c" /></datalist>
        </label>
        <label>저자<input v-model="form.author" maxlength="60" /></label>
      </div>
      <div class="two">
        <label>책 상태 *
          <select v-model="form.condition">
            <option v-for="(label, k) in CONDITION_LABEL" :key="k" :value="k">{{ label }}</option>
          </select>
        </label>
        <label
          >가격(원) *<input type="number" v-model="form.price" required min="0" max="1000000" step="100" />
          <small class="muted">{{ form.price === "" ? "" : Number(form.price) === 0 ? "무료 나눔" : won(Number(form.price)) }}</small>
        </label>
      </div>
      <label
        >설명<textarea v-model="form.description" maxlength="2000" placeholder="필기 여부, 거래 장소 등"></textarea>
        <small class="muted counter">{{ form.description.length }} / 2000</small>
      </label>
      <div class="actions">
        <button :disabled="ui.busy">{{ id ? "수정 저장" : "등록하기" }}</button>
        <a class="button secondary" :href="id ? `#/listings/${id}` : '#/'">취소</a>
      </div>
    </form>
  </section>
</template>
