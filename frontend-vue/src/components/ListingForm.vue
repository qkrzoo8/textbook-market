<script setup>
import { reactive, ref, computed, onMounted, onUnmounted, watch } from "vue";
import { api, newIdempotencyKey, CONDITION_LABEL, CATEGORY_LABEL, won } from "../api";
import { ui, run, go, fetchData, notify } from "../ui";
import { shrinkImage } from "../image";
import PhotoPicker from "./PhotoPicker.vue";
import CoverSearch from "./CoverSearch.vue";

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
    // 교양은 단과대학과 무관하므로 단과대학 없이 과목을 불러온다
    const general = category === "GENERAL";
    if (!general && !college) return (courseOptions.value = []);
    const list = await api
      .courses({ college: general ? "" : college, category, department: category === "MAJOR" ? department : "" })
      .catch(() => []);
    courseOptions.value = [...new Set(list.map((c) => c.name))];
  },
);
const ready = ref(!props.id);

// 사진: 수정 화면에서는 고르는 즉시 올리고, 새 등록에서는 등록이 끝난 뒤 한꺼번에 올린다
const saved = ref([]); // 서버에 있는 사진 { id, url }
const pending = ref([]); // 아직 안 올린 사진 { key, blob, url }
const cover = ref(null); // 새 등록에서 고른 실제 표지 { url } — 등록 후 맨 먼저 저장해 대표 사진이 된다
let seq = 0;
const shown = computed(() => [
  ...(cover.value ? [{ key: "cover", url: cover.value.url, label: "실제 표지" }] : []),
  ...saved.value.map((p, i) => ({ key: `s${p.id}`, url: p.url, label: `사진 ${i + 1}` })),
  ...pending.value.map((p, i) => ({ key: p.key, url: p.url, label: `새 사진 ${saved.value.length + i + 1}` })),
]);
onUnmounted(() => pending.value.forEach((p) => URL.revokeObjectURL(p.url)));

async function addPhotos(files) {
  const blobs = [];
  for (const f of files) {
    try {
      blobs.push(await shrinkImage(f));
    } catch (e) {
      notify(e.message, "error");
    }
  }
  if (!props.id) {
    for (const blob of blobs) pending.value.push({ key: `p${++seq}`, blob, url: URL.createObjectURL(blob) });
    return;
  }
  if (blobs.length)
    run(async () => {
      for (const blob of blobs) saved.value.push(await api.uploadPhoto(props.id, blob));
    }, "사진을 올렸습니다.");
}
// 표지를 고르면 비어 있는 저자 칸도 채운다
function pickCover(b) {
  if (!form.author && b.authors.length) form.author = b.authors.join(", ").slice(0, 60);
  if (!props.id) {
    if (!cover.value && shown.value.length >= 5) return notify("사진은 5장까지입니다. 하나를 지운 뒤 표지를 고르세요.", "error");
    cover.value = { url: b.thumbnail };
    return;
  }
  run(async () => {
    saved.value.push(await api.setCover(props.id, b.thumbnail));
  }, "표지를 사진으로 저장했습니다.");
}
function removePhoto(key) {
  if (key === "cover") return void (cover.value = null);
  if (key.startsWith("p")) {
    const i = pending.value.findIndex((p) => p.key === key);
    URL.revokeObjectURL(pending.value[i].url);
    pending.value.splice(i, 1);
    return;
  }
  const id = Number(key.slice(1));
  run(async () => {
    await api.deletePhoto(props.id, id);
    saved.value = saved.value.filter((p) => p.id !== id);
  }, "사진을 삭제했습니다.");
}
// 이 폼 한 번에 대한 키. 버튼을 여러 번 눌러도 교재는 하나만 등록된다.
const key = newIdempotencyKey();

onMounted(async () => {
  colleges.value = await api.colleges().catch(() => []);
  // 목록에서 단과대학을 고른 상태로 왔다면 미리 채운다
  const pre = new URLSearchParams(location.hash.split("?")[1] || "");
  if (!props.id && pre.get("college")) form.college = pre.get("college");
  if (!props.id && CATEGORY_LABEL[pre.get("category")]) form.category = pre.get("category");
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
    saved.value = l.photos || [];
    ready.value = true;
  }).then((ok) => !ok && go(`/listings/${props.id}`));
});

function save() {
  const general = form.category === "GENERAL";
  const input = {
    ...form,
    price: Number(form.price),
    college: general ? "" : form.college,
    department: form.category === "MAJOR" ? form.department : "",
  };
  run(async () => {
    const result = props.id ? await api.updateListing(props.id, input) : await api.createListing(input, key);
    // 새 등록이면 골라 둔 사진을 이어서 올린다. 일부가 실패해도 글은 등록된 상태로 이동한다.
    let failed = 0;
    if (cover.value) {
      try {
        await api.setCover(result.id, cover.value.url);
      } catch {
        failed++;
      }
      cover.value = null;
    }
    while (pending.value.length) {
      const p = pending.value[0];
      try {
        await api.uploadPhoto(result.id, p.blob);
      } catch {
        failed++;
      }
      URL.revokeObjectURL(p.url);
      pending.value.shift();
    }
    go(`/listings/${result.id}`);
    if (failed) throw new Error(`등록은 되었지만 사진 ${failed}장을 올리지 못했습니다. 수정 화면에서 다시 올려주세요.`);
  }, props.id ? "판매 정보를 수정했습니다." : "판매 등록을 완료했습니다.");
}
</script>

<template>
  <section v-if="ready" class="card narrow">
    <h1>{{ id ? "판매 정보 수정" : "교재 판매 등록" }}</h1>
    <form @submit.prevent="save">
      <label>교재명 *<input v-model="form.title" required maxlength="100" /></label>
      <CoverSearch :initial="form.title" :disabled="ui.busy" @pick="pickCover" />
      <fieldset class="segmented">
        <legend>구분 *</legend>
        <label v-for="(label, k) in CATEGORY_LABEL" :key="k" :class="{ on: form.category === k }">
          <input type="radio" name="category" :value="k" v-model="form.category" />{{ label }}
        </label>
      </fieldset>
      <p v-if="form.category === 'GENERAL'" class="muted">교양 교재는 단과대학과 상관없이 한곳에 모여 보입니다.</p>
      <label v-else>단과대학 *
        <select v-model="form.college" required>
          <option value="" disabled>선택하세요</option>
          <option v-for="c in colleges" :key="c.code" :value="c.code">{{ c.name }}</option>
        </select>
      </label>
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
      <PhotoPicker :photos="shown" :disabled="ui.busy" @add="addPhotos" @remove="removePhoto" />
      <div class="actions">
        <button :disabled="ui.busy">{{ id ? "수정 저장" : "등록하기" }}</button>
        <a class="button secondary" :href="id ? `#/listings/${id}` : '#/'">취소</a>
      </div>
    </form>
  </section>
</template>
