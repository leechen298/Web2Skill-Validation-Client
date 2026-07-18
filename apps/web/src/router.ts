import { createRouter, createWebHistory } from "vue-router";
import FormPage from "./pages/FormPage.vue";
import TablePage from "./pages/TablePage.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", redirect: "/table" },
    { path: "/table", component: TablePage },
    { path: "/form", component: FormPage }
  ]
});
