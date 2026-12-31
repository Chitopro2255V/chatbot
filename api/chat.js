import { handleChat, handleStatus } from '../lib/chat.js';

export const GET = () => handleStatus();
export const POST = (request) => handleChat(request);
