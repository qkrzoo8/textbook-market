<script setup>
import { reactive, ref, onMounted } from "vue";
import { api, newIdempotencyKey, CONDITION_LABEL } from "../api";
import { ui, run, go } from "../ui";

const props = defineProps({ id: Number });
const form = reactive({ title: "", author: "", course: "", condition: "B", price: 10000, description: "" });
const ready = ref(!props.id);
// 이 폼 한 번에 대한 키. 버튼을 여러 번 눌러도 교재는 하나만 등록된다.
const key = newIdempotencyKey();

onMounted(() => {
  if (!props.id) return;
  run(async () => {
    const l = await api.listing(props.id);
    if (l.status !== "ON_SALE") throw new Error("판매중인 교재만 수정할 수 있습니다.");
    Object.assign(form, {
      title: l.title,
      author: l.author,
      course: l.course,
      condition: l.condition,
      price: l.price,
      description: l.description,
    });
    ready.value = true;
  }).then((ok) => !ok && go(`/listings/${props.id}`));
});

function save() {
  const input = { ...form, price: Number(form.price) };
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
        <label>과목명<input v-model="form.course" maxlength="60" placeholder="예: 운영체제" /></label>
        <label>저자<input v-model="form.author" maxlength="60" /></label>
      </div>
      <div class="two">
        <label>책 상태 *
          <select v-model="form.condition">
            <option v-for="(label, k) in CONDITION_LABEL" :key="k" :value="k">{{ label }}</option>
          </select>
        </label>
        <label>가격(원) *<input type="number" v-model="form.price" required min="0" max="1000000" step="100" /></label>
      </div>
      <label>설명<textarea v-model="form.description" maxlength="2000" placeholder="필기 여부, 거래 장소 등"></textarea></label>
      <div class="actions">
        <button :disabled="ui.busy">{{ id ? "수정 저장" : "등록하기" }}</button>
        <a class="button secondary" :href="id ? `#/listings/${id}` : '#/'">취소</a>
      </div>
    </form>
  </section>
</template>
