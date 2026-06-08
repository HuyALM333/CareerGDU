import { NextResponse } from "next/server"
import prisma from "@/database/prisma"
import { revalidatePath } from "next/cache"
import { saveBase64Image } from "@/lib/storage"

// DELETE /api/jobs/[id]
export async function DELETE(
    req: Request,
    { params }: { params: { id: string } }
) {
    try {
        const { id } = params

        // In real app: Check if user owns this job before deleting!
        const result = await prisma.job.delete({
            where: { id }
        })

        return NextResponse.json({ success: true, message: "Job deleted successfully" })
    } catch (error: any) {
        console.error("Delete job error:", error)
        if (error.code === 'P2025') {
            return NextResponse.json({ error: "Job not found" }, { status: 404 })
        }
        return NextResponse.json(
            { success: false, error: "Failed to delete job" },
            { status: 500 }
        )
    }
}

// PATCH /api/jobs/[id] - Update Job Details
export async function PATCH(
    req: Request,
    { params }: { params: { id: string } }
) {
    try {
        const { id } = params
        const body = await req.json()

        // Filter safeguard fields
        const { _id, creatorId: bodyCreatorId, id: bodyId, ...updateFields } = body

        // Lấy thông tin job cũ để biết creatorId và status cũ
        const currentJob = await prisma.job.findUnique({
            where: { id }
        })

        if (!currentJob) {
            return NextResponse.json({ error: "Job not found" }, { status: 404 })
        }

        const updateData: any = {}

        // --- String fields ---
        const stringFields = [
            "title", "company", "description", "location", "type", "field",
            "experience", "education", "salary", "website", "documentName",
            "logoFit", "deadline"
        ]
        for (const f of stringFields) {
            if (updateFields[f] !== undefined) {
                updateData[f] = updateFields[f]
            }
        }

        // --- Numeric fields ---
        if (updateFields.salaryMin !== undefined) {
            const num = Number(updateFields.salaryMin)
            updateData.salaryMin = isNaN(num) ? null : num
        }
        if (updateFields.salaryMax !== undefined) {
            const num = Number(updateFields.salaryMax)
            updateData.salaryMax = isNaN(num) ? null : num
        }
        if (updateFields.quantity !== undefined) {
            updateData.quantity = Number(updateFields.quantity)
        }

        // --- Boolean fields ---
        if (updateFields.isNegotiable !== undefined) {
            updateData.isNegotiable = updateFields.isNegotiable
        }

        // --- JSON array fields ---
        if (updateFields.requirements !== undefined) {
            updateData.requirements = Array.isArray(updateFields.requirements)
                ? updateFields.requirements
                : typeof updateFields.requirements === 'string'
                    ? updateFields.requirements.split('\n').filter((line: string) => line.trim() !== "")
                    : []
        }

        if (updateFields.benefits !== undefined) {
            updateData.benefits = Array.isArray(updateFields.benefits)
                ? updateFields.benefits
                : []
        }

        if (updateFields.detailedBenefits !== undefined) {
            updateData.detailedBenefits = Array.isArray(updateFields.detailedBenefits)
                ? updateFields.detailedBenefits
                : typeof updateFields.detailedBenefits === 'string'
                    ? updateFields.detailedBenefits.split('\n').filter((line: string) => line.trim() !== "")
                    : []
        }

        if (updateFields.relatedMajors !== undefined) {
            updateData.relatedMajors = Array.isArray(updateFields.relatedMajors)
                ? updateFields.relatedMajors
                : []
        }

        // --- Status & admin fields ---
        if (updateFields.status !== undefined) {
            updateData.status = updateFields.status
        }

        if (updateFields.adminFeedback !== undefined) {
            updateData.adminFeedback = updateFields.adminFeedback
        }

        // --- Contact fields ---
        if (updateFields.contactEmail !== undefined) {
            updateData.contactEmail = updateFields.contactEmail || null
        }
        if (updateFields.contactPhone !== undefined) {
            updateData.contactPhone = updateFields.contactPhone || null
        }

        // --- Logo (base64) ---
        if (updateFields.logo !== undefined) {
            if (typeof updateFields.logo === 'string' && updateFields.logo.startsWith('data:')) {
                const logoUrl = await saveBase64Image(updateFields.logo, "logos")
                if (logoUrl) {
                    updateData.logo = logoUrl
                }
            } else if (typeof updateFields.logo === 'string') {
                updateData.logo = updateFields.logo
            }
        }

        // --- Document (base64) ---
        if (updateFields.documentUrl !== undefined) {
            if (
                typeof updateFields.documentUrl === "string" &&
                updateFields.documentUrl.startsWith("data:")
            ) {
                const uploaded = await saveBase64Image(updateFields.documentUrl, "documents")
                if (uploaded) {
                    updateData.documentUrl = uploaded
                }
            } else if (typeof updateFields.documentUrl === "string") {
                updateData.documentUrl = updateFields.documentUrl
            }
        }

        // --- Auto status sync: if deadline is updated to a future date and current status is 'expired'/'closed', re-activate ---
        const newDeadline = updateData.deadline
        const isDeadlineUpdated = newDeadline !== undefined
        const now = new Date()
        const startOfToday = new Date(now.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }) + 'T00:00:00+07:00')

        if (isDeadlineUpdated && newDeadline && newDeadline !== "Vô thời hạn") {
            // Parse deadline string (expected format: YYYY-MM-DD)
            const deadlineDate = new Date(newDeadline + 'T23:59:59+07:00')
            if (!isNaN(deadlineDate.getTime()) && deadlineDate >= startOfToday) {
                // Deadline is in the future → reactivate if job was expired/closed
                if (currentJob.status === 'expired' || currentJob.status === 'closed') {
                    updateData.status = 'active'
                    updateData.postedAt = new Date()
                }
            }
        }

        // If job is being activated or renewed via explicit status change, refresh postedAt
        if (
            updateData.status === 'active' &&
            currentJob.status !== 'active'
        ) {
            if (!updateData.postedAt) {
                updateData.postedAt = new Date()
            }
        }

        await prisma.job.update({
            where: { id },
            data: updateData
        })

        // Notification Logic: Thông báo cho Employer khi status thay đổi
        if (updateData.status && updateData.status !== currentJob.status) {
            try {
                let message = ""
                let title = ""

                if (updateData.status === 'active') {
                    title = "Tin tuyển dụng được duyệt"
                    message = `Tin tuyển dụng "${currentJob.title}" của bạn đã được phê duyệt và hiển thị công khai.`
                } else if (updateData.status === 'rejected') {
                    title = "Tin tuyển dụng cần chỉnh sửa"
                    const reason = updateData.adminFeedback || body.rejectionReason
                    if (reason) {
                        message = `Tin tuyển dụng "${currentJob.title}" cần chỉnh sửa thêm. Lý do: ${reason}`
                    } else {
                        message = `Tin tuyển dụng "${currentJob.title}" của bạn cần được chỉnh sửa trước khi đăng. Vui lòng kiểm tra và cập nhật lại.`
                    }
                }

                if (title && currentJob.creatorId) {
                    await prisma.notification.create({
                        data: {
                            userId: currentJob.creatorId,
                            type: 'system',
                            title: title,
                            message: message,
                            link: `/dashboard/my-jobs`
                        }
                    })
                }
            } catch (err) {
                console.error("Failed to create status notification:", err)
            }
        }

        // Revalidate paths to refresh cache
        revalidatePath("/jobs/" + id)
        revalidatePath("/")
        revalidatePath("/dashboard/my-jobs")

        return NextResponse.json({ success: true, message: "Job updated successfully" })
    } catch (error) {
        console.error("Update job error:", error)
        return NextResponse.json(
            { success: false, error: "Failed to update job" },
            { status: 500 }
        )
    }
}

// GET /api/jobs/[id] - Get Single Job Details for Edit
export async function GET(
    req: Request,
    { params }: { params: { id: string } }
) {
    try {
        const { id } = await params

        const job = await prisma.job.findUnique({
            where: { id }
        })

        if (!job) {
            return NextResponse.json({ error: "Job not found" }, { status: 404 })
        }

        return NextResponse.json({
            success: true,
            data: { ...job, _id: job.id }
        })
    } catch (error) {
        console.error("Get job error:", error)
        return NextResponse.json(
            { success: false, error: "Failed to fetch job" },
            { status: 500 }
        )
    }
}

