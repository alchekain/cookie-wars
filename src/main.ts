import { bootstrap } from "./render";

const root = document.getElementById("app");
if (!root) {
  throw new Error("Не найден корневой элемент #app");
}
bootstrap(root);
