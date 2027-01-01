import { cable } from '@hotwired/turbo-rails';

// Turbo may already be connecting streams when this module loads. Reuse its
// pending consumer as well as its established one so presence adds no socket.
export default await cable.getConsumer();
