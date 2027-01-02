// A new-task page is a distinct document so a prior login or board policy cannot block dictation.
const newTask = /^\/auction-houses\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/new\/?$/i;

export function documentPermissions(path: string, html: boolean, status: number) {
  const microphone = html && status === 200 && newTask.test(path) ? "(self)" : "()";
  return `camera=(), microphone=${microphone}, geolocation=(), payment=()`;
}
