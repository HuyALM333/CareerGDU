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

        // Filter fields to safeguard
        const { _id, creatorId, id: bodyId, requesterId, requesterRole, ...updateFields } = body

        // Lấy thông tin job cũ để biết creatorId và status cũ
        const currentJob = await prisma.job.findUnique({
            where: { id }
        })

        if (!currentJob) {
            return NextResponse.json({ error: "Job not found" }, { status: 404 })
        }

        // 🔒 Permission: Admin cannot edit jobs created by Employer
        if (
            requesterRole === 'admin' &&
            requesterId &&
            currentJob.creatorId !== requesterId
        ) {
            return NextResponse.json(
                { error: "Bạn không có quyền chỉnh sửa nội dung tin tuyển dụng của nhà tuyển dụng." },
                { status: 403 }
            )
        }

        const updateData: any = {}

        // --- Text/String fields ---
        if (updateFields.title !== undefined) updateData.title = updateFields.title
        if (updateFields.company !== undefined) updateData.company = updateFields.company
        if (updateFields.description !== undefined) updateData.description = updateFields.description
        if (updateFields.website !== undefined) updateData.website = updateFields.website || null
        if (updateFields.location !== undefined) updateData.location = updateFields.location
        if (updateFields.type !== undefined) updateData.type = updateFields.type
        if (updateFields.field !== undefined) updateData.field = updateFields.field
        if (updateFields.experience !== undefined) updateData.experience = updateFields.experience || null
        if (updateFields.education !== undefined) updateData.education = updateFields.education || null
        if (updateFields.salary !== undefined) updateData.salary = updateFields.salary
        if (updateFields.contactEmail !== undefined) updateData.contactEmail = updateFields.contactEmail || null
        if (updateFields.contactPhone !== undefined) updateData.contactPhone = updateFields.contactPhone || null
        if (updateFields.documentName !== undefined) updateData.documentName = updateFields.documentName || null
        if (updateFields.logoFit !== undefined) updateData.logoFit = updateFields.logoFit

        // --- Boolean fields ---
        if (updateFields.isNegotiable !== undefined) updateData.isNegotiable = updateFields.isNegotiable

        // --- Numeric fields ---
        if (updateFields.salaryMin !== undefined) {
            const num = Number(updateFields.salaryMin)
            updateData.salaryMin = isNaN(num) ? null : num
        }
        if (updateFields.salaryMax !== undefined) {
            const num = Number(updateFields.salaryMax)
            updateData.salaryMax = isNaN(num) ? null : num
        }
        if (updateFields.quantity !== undefined) updateData.quantity = updateFields.quantity

        // --- Date / Deadline fields ---
        if (updateFields.deadline !== undefined) updateData.deadline = updateFields.deadline

        // --- JSON Array fields ---
        if (updateFields.requirements !== undefined) {
            updateData.requirements = Array.isArray(updateFields.requirements)
                ? updateFields.requirements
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
                : []
        }
        if (updateFields.relatedMajors !== undefined) {
            updateData.relatedMajors = Array.isArray(updateFields.relatedMajors)
                ? updateFields.relatedMajors
                : []
        }

        // --- Status ---
        if (updateFields.status !== undefined) {
            updateData.status = updateFields.status
        }
        if (updateFields.adminFeedback !== undefined) {
            updateData.adminFeedback = updateFields.adminFeedback
        }

        // --- Document URL (handle base64 upload) ---
        if (updateFields.documentUrl !== undefined) {
            if (
                typeof updateFields.documentUrl === "string" &&
                updateFields.documentUrl.startsWith("data:")
            ) {
                updateData.documentUrl = null
            } else if (typeof updateFields.documentUrl === "string") {
                updateData.documentUrl = updateFields.documentUrl
            }
        }

        // --- Logo (handle base64 upload) ---
        if (updateFields.logo !== undefined) {
            if (
                typeof updateFields.logo === "string" &&
                updateFields.logo.startsWith("data:")
            ) {
                const uploaded = await saveBase64Image(updateFields.logo, "logos")
                if (uploaded) {
                    updateData.logo = uploaded
                }
            } else if (typeof updateFields.logo === "string" && updateFields.logo) {
                updateData.logo = updateFields.logo
            }
        }

        // If job is being activated or renewed, refresh the postedAt date
        if (
            updateData.status === 'active' &&
            currentJob.status !== 'active'
        ) {
            updateData.postedAt = new Date()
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
                    const reason = updateData.rejectionReason || body.rejectionReason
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
        revalidatePath("/jobs")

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

