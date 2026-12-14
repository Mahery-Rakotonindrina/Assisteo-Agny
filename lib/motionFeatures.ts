// Motion's animation, gesture, drag and layout features, loaded after the first paint
// by the LazyMotion in pages/_app.tsx. domMax because HistoryItem drags and several
// lists animate with `layout`.
import { domMax } from "framer-motion";

export default domMax;
