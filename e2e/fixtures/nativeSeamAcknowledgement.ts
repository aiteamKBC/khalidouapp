/** Recover a lost CDP acknowledgement only after observing completed setup.
 * Never repeat installation or recover a failed application assertion.
 */
export async function installAcknowledgedNativeSeams(
  install: () => Promise<unknown>,
  completed: () => Promise<boolean>,
): Promise<void> {
  try {
    await install();
  } catch (error) {
    if (!(error instanceof Error) || !error.message.endsWith("Resulting promise was garbage collected.")) {
      throw error;
    }
    let verified = false;
    try {
      verified = await completed();
    } catch {
      // Keep the original transport failure when completion cannot be proved.
    }
    if (!verified) throw error;
    console.warn("[e2e] Lost native-seam acknowledgement; completed installation verified without retry.");
  }
}
